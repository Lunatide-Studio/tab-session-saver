/**
 * background.js
 *
 * MV3 service worker (Chrome/Opera) / background script (Firefox).
 *
 * Responsibility: capture the current window's tabs + tab groups via the
 * browser APIs, normalize them with buildSession(), and hand the result back
 * to whoever asked (the popup) via message passing. Also owns the
 * bookmarks-writing path (and now the bookmarks-folder-LISTING path too),
 * since browser.bookmarks is available here just as well as in the popup and
 * keeping all browser-API side effects in one place keeps the popup a thin
 * UI layer.
 *
 * Deliberately does NOT own HTML-export/download logic: MV3 service workers
 * don't reliably retain Blob/URL.createObjectURL access, but the popup (a
 * real page) does, so that path is built and downloaded from popup.js using
 * the pure src/lib/html-exporter.js helpers.
 *
 * Cross-browser differences (Chrome/Opera vs Firefox) are handled the same
 * way everywhere in this extension: runtime feature-detection/normalization
 * via src/lib/capabilities.js and src/lib/bookmarks-tree.js, never a
 * browser-name branch.
 */

import browser from 'webextension-polyfill';
import { buildSession } from '../lib/session-model.js';
import { saveSessionToBookmarks } from '../lib/bookmarks-saver.js';
import { flattenBookmarkFolders, buildFolderTree } from '../lib/bookmarks-tree.js';
import { hasTabGroups } from '../lib/capabilities.js';

/** Message type constants — the single shared contract with the popup. */
export const MSG_CAPTURE_SESSION = 'CAPTURE_SESSION';
export const MSG_SAVE_TO_BOOKMARKS = 'SAVE_TO_BOOKMARKS';
export const MSG_LIST_BOOKMARK_FOLDERS = 'LIST_BOOKMARK_FOLDERS';

/**
 * Zero-arg convenience wrapper around capabilities.hasTabGroups(), bound to
 * this module's own `browser` singleton. Exported (rather than kept private)
 * so it can be unit tested directly, and so callers here don't need to
 * thread `browser` through by hand.
 * @returns {boolean}
 */
export function isTabGroupsSupported() {
  return hasTabGroups(browser);
}

/**
 * Query all tabs in the given window.
 * @param {number} windowId
 */
async function queryTabs(windowId) {
  return browser.tabs.query({ windowId });
}

/**
 * Query all tab groups in the given window, or return [] when unsupported.
 * @param {number} windowId
 */
async function queryGroups(windowId) {
  if (!isTabGroupsSupported()) {
    return [];
  }
  try {
    return await browser.tabGroups.query({ windowId });
  } catch (err) {
    // Defensive: some browsers may expose the API shape but still throw
    // (e.g. an early/partial implementation). Degrade rather than crash.
    console.warn('[background] tabGroups.query failed, continuing without groups:', err);
    return [];
  }
}

/**
 * Resolves the id of the window the popup was actually opened from.
 *
 * Deliberately does NOT use browser.windows.getCurrent() — that resolves
 * relative to the CALLING context, and this function runs inside the MV3
 * background service worker, which has no "current window" of its own the
 * way a popup or a tab does. In practice (confirmed via a real Chrome
 * install, not just inspection) this made captureCurrentWindowSession()
 * silently capture the wrong window — one with as little as a single tab
 * — instead of the window the user actually had open, with no error at
 * all: buildSession() happily builds a valid-looking Session out of
 * whatever handful of tabs the wrong window happened to have.
 *
 * browser.tabs.query({ active: true, currentWindow: true }) is the
 * standard, reliable way to ask "what's the active tab in the window this
 * message actually came from" — Chrome/Opera/Firefox all resolve
 * `currentWindow: true` against the message's real calling context, not
 * the service worker's own ambient state, which is exactly what
 * windows.getCurrent() lacks here.
 *
 * @returns {Promise<number>}
 * @throws {Error} if no active tab can be found at all (e.g. an
 *   unexpected browser state) — this is intentionally NOT swallowed, since
 *   silently falling back to some other window is exactly the bug this
 *   function exists to avoid.
 */
async function resolveCurrentWindowId() {
  const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!activeTab || typeof activeTab.windowId !== 'number') {
    throw new Error('resolveCurrentWindowId: could not determine the current window (no active tab found).');
  }
  return activeTab.windowId;
}

/**
 * Capture the current window (the window the popup was opened from) as a
 * normalized Session object.
 * @returns {Promise<{ session: import('../lib/session-model.js').Session, groupsSupported: boolean }>}
 */
export async function captureCurrentWindowSession() {
  const windowId = await resolveCurrentWindowId();

  const groupsSupported = isTabGroupsSupported();
  const [rawTabs, rawGroups] = await Promise.all([
    queryTabs(windowId),
    queryGroups(windowId),
  ]);

  const session = buildSession({ rawTabs, rawGroups, groupsSupported, windowId });
  return { session, groupsSupported };
}

/**
 * Write a captured session into the bookmarks tree. newFolderName, when
 * present, asks bookmarks-saver.js to create that folder FIRST (see its own
 * doc comment) — this is the create-on-save half of the expandable-tree
 * folder picker, normally produced by src/lib/folder-picker-model.js's
 * resolveSaveTarget on the popup side.
 * @param {{ session: import('../lib/session-model.js').Session, rootTitle?: string, parentFolderId?: string, newFolderName?: string }} payload
 */
async function saveToBookmarks(payload) {
  const { session, rootTitle, parentFolderId, newFolderName } = payload ?? {};
  if (!session) {
    throw new Error('saveToBookmarks: missing session in payload');
  }
  return saveSessionToBookmarks(session, browser.bookmarks, {
    sessionName: rootTitle,
    parentFolderId,
    newFolderName,
  });
}

/**
 * List every folder in the bookmarks tree, in BOTH shapes the popup needs:
 *   - folders: flat, depth-indexed list (flattenBookmarkFolders) — used to
 *     validate a remembered "last used folder" id still exists.
 *   - tree: nested structure (buildFolderTree) — used to actually RENDER
 *     the expandable tree UI.
 * Both are derived from a single browser.bookmarks.getTree() call, so
 * there's no risk of the two shapes ever disagreeing with each other.
 * See src/lib/bookmarks-tree.js for why neither hardcodes a fixed root
 * shape across Chrome/Opera/Firefox.
 * @returns {Promise<{ folders: import('../lib/bookmarks-tree.js').FolderOption[], tree: import('../lib/bookmarks-tree.js').FolderTreeNode[] }>}
 */
async function listBookmarkFolders() {
  const rawTree = await browser.bookmarks.getTree();
  return {
    folders: flattenBookmarkFolders(rawTree),
    tree: buildFolderTree(rawTree),
  };
}

/**
 * Central message handler, exported (rather than kept as an inline listener
 * callback) so it can be unit tested directly without needing to reach into
 * mock call internals to retrieve it.
 *
 * Contract:
 *   - { type: MSG_CAPTURE_SESSION }
 *       -> { ok: true, session, groupsSupported } | { ok: false, error }
 *   - { type: MSG_SAVE_TO_BOOKMARKS, payload: { session, rootTitle, parentFolderId?, newFolderName? } }
 *       -> { ok: true, topFolderId, groupFolderIds, newFolderId? } | { ok: false, error }
 *   - { type: MSG_LIST_BOOKMARK_FOLDERS }
 *       -> { ok: true, folders: FolderOption[], tree: FolderTreeNode[] } | { ok: false, error }
 *
 * Messages of any other type are ignored (returns undefined), so other
 * listeners — present or future — are free to handle them.
 *
 * @param {{ type?: string, payload?: object }} message
 */
export function handleMessage(message) {
  if (!message || typeof message.type !== 'string') {
    return undefined;
  }

  if (message.type === MSG_CAPTURE_SESSION) {
    return captureCurrentWindowSession()
      .then(({ session, groupsSupported }) => ({ ok: true, session, groupsSupported }))
      .catch((error) => {
        console.error('[background] captureCurrentWindowSession failed:', error);
        return { ok: false, error: String(error?.message ?? error) };
      });
  }

  if (message.type === MSG_SAVE_TO_BOOKMARKS) {
    return saveToBookmarks(message.payload)
      .then((result) => ({ ok: true, ...result }))
      .catch((error) => {
        console.error('[background] saveToBookmarks failed:', error);
        return { ok: false, error: String(error?.message ?? error) };
      });
  }

  if (message.type === MSG_LIST_BOOKMARK_FOLDERS) {
    return listBookmarkFolders()
      .then(({ folders, tree }) => ({ ok: true, folders, tree }))
      .catch((error) => {
        console.error('[background] listBookmarkFolders failed:', error);
        return { ok: false, error: String(error?.message ?? error) };
      });
  }

  return undefined;
}

browser.runtime.onMessage.addListener(handleMessage);
