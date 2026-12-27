/**
 * bookmarks-saver.js
 *
 * Writes a Session into the browser's native bookmarks tree via
 * browser.bookmarks.create. Mirrors the structure produced by
 * html-exporter.js: one top-level folder named after the session, one
 * sub-folder per non-empty tab group, and ungrouped tabs placed directly
 * inside the top-level folder.
 *
 * Unlike session-model.js / html-exporter.js, this module *does* call a
 * browser API (bookmarks.create), so it takes that API in as a parameter
 * rather than importing webextension-polyfill directly. That keeps this
 * module trivially unit-testable with a plain mock object, and leaves the
 * caller (popup.js, via background.js) responsible for supplying the real
 * `browser.bookmarks`.
 *
 * NEW-FOLDER-ON-SAVE: options.newFolderName lets the caller ask for a NEW
 * parent folder to be created at save time, rather than an already-existing
 * one. This is the "create on save" half of the expandable-tree folder
 * picker (see src/lib/folder-picker-model.js's resolveSaveTarget, which
 * produces exactly the { newFolderName, parentFolderId } shape this module
 * consumes) — nothing touches real bookmarks for a pending new folder until
 * the whole session actually gets saved, so cancelling the popup never
 * leaves an orphan empty folder behind.
 *
 * ERROR WRAPPING: some browsers reject bookmarks.create() with a message
 * that's technically present but practically useless — e.g. Opera's
 * synthetic Pinboard/Speed Dials/Trash containers are listed by
 * bookmarks.getTree() as if they were ordinary writable folders (see
 * bookmarks-tree.js's own "never hardcode root names" design — we can't
 * tell these apart from real folders ahead of time), but bookmarks.create()
 * rejects a write into them with a bare `Error: Unknown error.`. Every
 * bookmarksApi.create() call in this module is wrapped so a failure becomes
 * an actionable message instead of that opaque text reaching the user
 * verbatim — see wrapBookmarksError() below. The original browser error is
 * preserved (both in the wrapped message's own text, and via `.cause`) so
 * nothing is actually lost, it's just not the FIRST thing the user reads.
 */

/**
 * @typedef {Object} BookmarksApi
 * @property {(details: {parentId?: string, title?: string, url?: string}) => Promise<{id: string}>} create
 *   Matches the shape of browser.bookmarks.create for our purposes: passing
 *   only `title` (and `parentId`) creates a folder; also passing `url`
 *   creates a bookmark instead. See createFolder/createBookmarkForTab below.
 * @property {(id: string) => Promise<void>} [removeTree]
 *   Optional (standard across Chrome/Opera/Firefox `browser.bookmarks`):
 *   used to roll back a partially-created folder tree if `create()` fails
 *   mid-save.
 */

/**
 * Wraps a raw bookmarks.create() rejection with a clearer, actionable
 * message. Deliberately generic about WHY it might have failed (rather
 * than guessing "this is Pinboard" from a folder id/title, which would
 * require hardcoding browser-specific names — exactly what this project's
 * bookmarks-tree.js avoids doing) since the real, common cause across
 * Chrome/Opera/Firefox is "this parent doesn't behave like a normal
 * writable folder," regardless of what it's actually called.
 *
 * The original browser error is preserved twice: inline in the message
 * text (so it's visible without needing to inspect `.cause`, e.g. if a user
 * copies the status text into a bug report) and via `.cause` (for our own
 * console.error logging in background.js).
 *
 * Exported (rather than kept module-private) so it's unit-testable
 * directly, same rationale as bookmarks-tree.js's resolvePreselectedFolderId
 * — a decision that matters this much shouldn't only be exercised
 * indirectly through a much larger function's thrown errors.
 *
 * @param {string} action human-readable description of what failed, e.g. `create the "Work" folder`
 * @param {unknown} originalError whatever bookmarksApi.create() rejected with
 * @returns {Error}
 */
export function wrapBookmarksError(action, originalError) {
  const originalMessage = originalError?.message ?? String(originalError);
  const wrapped = new Error(
    `Couldn't ${action} here — this location may not support new bookmarks. ` +
    `Try a different folder. (Browser said: "${originalMessage}")`
  );
  wrapped.cause = originalError;
  return wrapped;
}

/**
 * Create a bookmarks folder.
 * @param {BookmarksApi} bookmarksApi
 * @param {string} title
 * @param {string} [parentId] omit to use the browser's default bookmarks location
 * @returns {Promise<string>} the new folder's id
 */
async function createFolder(bookmarksApi, title, parentId) {
  try {
    const node = await bookmarksApi.create(
      parentId ? { parentId, title } : { title }
    );
    return node.id;
  } catch (err) {
    throw wrapBookmarksError(`create the "${title}" folder`, err);
  }
}

/**
 * Create a single bookmark for a tab inside the given parent folder.
 * @param {BookmarksApi} bookmarksApi
 * @param {string} parentId
 * @param {import('./session-model.js').SessionTab} tab
 */
async function createBookmarkForTab(bookmarksApi, parentId, tab) {
  try {
    await bookmarksApi.create({
      parentId,
      title: tab.title,
      url: tab.url,
    });
  } catch (err) {
    throw wrapBookmarksError(`save the bookmark "${tab.title}"`, err);
  }
}

/**
 * Resolves the actual parent folder id the session's top-level folder
 * should be created under, creating a brand-new folder first if the caller
 * asked for one via options.newFolderName.
 *
 * - No newFolderName: the existing options.parentFolderId is used as-is
 *   (or undefined, meaning "browser's default location" — unchanged from
 *   this module's original behavior).
 * - newFolderName given: create that folder now, nested under
 *   options.parentFolderId (or top-level if that's also absent), and
 *   return ITS new id as the resolved parent — this is the one moment a
 *   pending-new folder actually gets created in real bookmarks.
 *
 * @param {BookmarksApi} bookmarksApi
 * @param {Object} options
 * @param {string} [options.parentFolderId]
 * @param {string} [options.newFolderName]
 * @returns {Promise<string|undefined>}
 */
async function resolveParentFolderId(bookmarksApi, options) {
  if (!options.newFolderName) {
    return options.parentFolderId;
  }
  return createFolder(bookmarksApi, options.newFolderName, options.parentFolderId);
}

/**
 * Best-effort cleanup of a partially created session tree when a later
 * `bookmarksApi.create()` fails mid-save. Never masks the original save error
 * if `removeTree` is absent or itself rejects.
 * @param {BookmarksApi} bookmarksApi
 * @param {string|undefined} folderId
 */
async function rollbackCreatedTree(bookmarksApi, folderId) {
  if (!folderId || typeof bookmarksApi?.removeTree !== 'function') {
    return;
  }
  try {
    await bookmarksApi.removeTree(folderId);
  } catch (rollbackErr) {
    console.warn(`[bookmarks-saver] rollback removeTree("${folderId}") failed:`, rollbackErr);
  }
}

/**
 * Save a full Session into the bookmarks tree.
 *
 * @param {import('./session-model.js').Session} session
 * @param {BookmarksApi} bookmarksApi typically `browser.bookmarks`
 * @param {Object} [options]
 * @param {string} [options.sessionName] title for the top-level folder; falls back to a generic label
 * @param {string} [options.parentFolderId] an EXISTING folder to create the top-level folder inside;
 *   omit to let the browser place it in its default bookmarks location. If
 *   options.newFolderName is also given, this becomes that NEW folder's own
 *   parent instead (see resolveParentFolderId above).
 * @param {string} [options.newFolderName] create a brand-new folder with this
 *   name first (nested under options.parentFolderId, or top-level if that's
 *   also omitted), then use IT as the session's actual parent folder. See
 *   src/lib/folder-picker-model.js's resolveSaveTarget for how this is
 *   normally produced.
 * @returns {Promise<{ topFolderId: string, groupFolderIds: Record<number, string>, newFolderId?: string }>}
 *   ids of the created folders, mainly useful for tests/debugging.
 *   newFolderId is present only when options.newFolderName was given —
 *   callers that persist a "last used folder" preference (see
 *   src/lib/preferences.js) should remember THIS id, not the original
 *   parentFolderId, since that's the real folder the session ended up in.
 * @throws {Error} with an actionable, wrapped message (see wrapBookmarksError)
 *   if any underlying bookmarksApi.create() call is rejected by the browser.
 */
export async function saveSessionToBookmarks(session, bookmarksApi, options = {}) {
  const sessionName = options.sessionName ?? 'Tab Session';

  const resolvedParentFolderId = await resolveParentFolderId(bookmarksApi, options);
  // If create-on-save made a brand-new parent folder, it is the outermost
  // node we created — removing it rolls back both the empty new folder and
  // any partial session tree inside it. Otherwise topFolderId is the root.
  const newFolderId = options.newFolderName ? resolvedParentFolderId : undefined;
  let rollbackRootId = newFolderId;

  try {
    const topFolderId = await createFolder(bookmarksApi, sessionName, resolvedParentFolderId);
    if (!rollbackRootId) {
      rollbackRootId = topFolderId;
    }

    /** @type {Record<number, string>} */
    const groupFolderIds = {};

    for (const group of session.groups) {
      if (group.tabs.length === 0) continue;

      const groupFolderId = await createFolder(bookmarksApi, group.title, topFolderId);
      groupFolderIds[group.id] = groupFolderId;

      // Sequential, not Promise.all: bookmarks.create ordering determines the
      // resulting on-screen order within the folder, and we want that order to
      // match the tabs' original left-to-right order.
      for (const tab of group.tabs) {
        await createBookmarkForTab(bookmarksApi, groupFolderId, tab);
      }
    }

    for (const tab of session.ungroupedTabs) {
      await createBookmarkForTab(bookmarksApi, topFolderId, tab);
    }

    const result = { topFolderId, groupFolderIds };
    if (newFolderId) {
      result.newFolderId = newFolderId;
    }
    return result;
  } catch (err) {
    await rollbackCreatedTree(bookmarksApi, rollbackRootId);
    throw err;
  }
}
