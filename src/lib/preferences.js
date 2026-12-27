/**
 * preferences.js
 *
 * Small persisted-preferences layer. Currently remembers two things:
 *   1. The session-name *prefix* the user prefers (e.g. "Tab Session",
 *      "Work Backup") — not the full name, since the full name always has
 *      a fresh timestamp appended and remembering THAT verbatim would be
 *      useless the next time the popup opens.
 *   2. The last-used bookmarks parent-folder id, so repeated saves default
 *      to wherever the user chose last time instead of the browser's
 *      default bookmarks location every single time.
 *
 * Takes a storage-like API in as a parameter (matching the same dependency-
 * injection pattern as bookmarks-saver.js taking `bookmarksApi`) rather than
 * importing webextension-polyfill directly — keeps this trivially testable
 * with a plain mock object, no module mocking required. The caller (popup.js)
 * passes `browser.storage.local`, which already has this exact shape.
 */

/** @typedef {{ get: (keys: string|string[]) => Promise<object>, set: (obj: object) => Promise<void> }} StorageLocalApi */

/** The one key this module owns in storage.local for the name prefix.
 * Namespaced to avoid ever colliding with some future, unrelated preference. */
export const SESSION_NAME_PREFIX_KEY = 'sessionNamePrefix';

/** Falls back to this when nothing has been saved yet (first run). Matches
 * the pre-existing hardcoded default in session-model.js's defaultSessionName. */
export const DEFAULT_SESSION_NAME_PREFIX = 'Tab Session';

/** The key this module owns in storage.local for the last-used parent folder. */
export const LAST_PARENT_FOLDER_ID_KEY = 'lastParentFolderId';

/**
 * Load the user's preferred session-name prefix, or the default if none has
 * been saved yet (or storage is empty/corrupted in some unexpected way).
 * @param {StorageLocalApi} storageApi typically `browser.storage.local`
 * @returns {Promise<string>}
 */
export async function loadSessionNamePrefix(storageApi) {
  try {
    const stored = await storageApi.get(SESSION_NAME_PREFIX_KEY);
    const value = stored?.[SESSION_NAME_PREFIX_KEY];
    return typeof value === 'string' && value.trim().length > 0
      ? value
      : DEFAULT_SESSION_NAME_PREFIX;
  } catch (err) {
    // Defensive: a storage read failure should never block the popup from
    // opening — just fall back to the default, same as "never used it before".
    console.warn('[preferences] failed to load sessionNamePrefix, using default:', err);
    return DEFAULT_SESSION_NAME_PREFIX;
  }
}

/**
 * Persist the user's preferred session-name prefix for next time.
 * Silently no-ops on a blank/whitespace-only prefix rather than saving an
 * empty preference that would just fall back to the default anyway.
 * @param {StorageLocalApi} storageApi typically `browser.storage.local`
 * @param {string} prefix
 * @returns {Promise<void>}
 */
export async function saveSessionNamePrefix(storageApi, prefix) {
  const trimmed = typeof prefix === 'string' ? prefix.trim() : '';
  if (trimmed.length === 0) return;

  try {
    await storageApi.set({ [SESSION_NAME_PREFIX_KEY]: trimmed });
  } catch (err) {
    // Defensive: failing to persist a preference should never break the
    // actual save-session flow that triggered this — just log and move on.
    console.warn('[preferences] failed to save sessionNamePrefix:', err);
  }
}

/**
 * Load the last-used bookmarks parent-folder id, or null if none has been
 * saved yet (or storage is empty/corrupted). Returning null (rather than
 * some sentinel string) mirrors saveSessionToBookmarks' own convention that
 * "no parentFolderId" means "let the browser use its default location" —
 * callers can pass this straight through without an extra translation step.
 *
 * Deliberately does NOT validate the id against the current bookmarks tree
 * here — this module only knows about storage, not about bookmarks. See
 * src/lib/bookmarks-tree.js's folderStillExists() for that check, which the
 * caller (popup.js) applies after fetching the current folder list.
 *
 * @param {StorageLocalApi} storageApi typically `browser.storage.local`
 * @returns {Promise<string|null>}
 */
export async function loadLastParentFolderId(storageApi) {
  try {
    const stored = await storageApi.get(LAST_PARENT_FOLDER_ID_KEY);
    const value = stored?.[LAST_PARENT_FOLDER_ID_KEY];
    return typeof value === 'string' && value.trim().length > 0 ? value : null;
  } catch (err) {
    console.warn('[preferences] failed to load lastParentFolderId, using none:', err);
    return null;
  }
}

/**
 * Persist the last-used bookmarks parent-folder id for next time.
 * Silently no-ops on a blank/missing id rather than saving a meaningless
 * empty preference.
 * @param {StorageLocalApi} storageApi typically `browser.storage.local`
 * @param {string} folderId
 * @returns {Promise<void>}
 */
export async function saveLastParentFolderId(storageApi, folderId) {
  const trimmed = typeof folderId === 'string' ? folderId.trim() : '';
  if (trimmed.length === 0) return;

  try {
    await storageApi.set({ [LAST_PARENT_FOLDER_ID_KEY]: trimmed });
  } catch (err) {
    // Defensive: failing to persist a preference should never break the
    // actual save-session flow that triggered this — just log and move on.
    console.warn('[preferences] failed to save lastParentFolderId:', err);
  }
}
