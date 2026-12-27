// capabilities.js
// Runtime feature-detection helpers. Never assume an API exists just because
// we're targeting "Chromium" or "Firefox" — browser versions drift, and
// Firefox's tabGroups support in particular is newer/less certain than
// Chrome's. Always check, never assume.

/**
 * Returns true if the current browser exposes a usable tabGroups API.
 * @param {typeof browser} browserApi - the webextension-polyfill browser object
 * @returns {boolean}
 */
export function hasTabGroups(browserApi) {
  return (
    typeof browserApi !== 'undefined' &&
    typeof browserApi.tabGroups !== 'undefined' &&
    typeof browserApi.tabGroups.query === 'function'
  );
}

/**
 * Returns true if the current browser exposes the downloads API
 * (used for the HTML export path).
 * @param {typeof browser} browserApi
 * @returns {boolean}
 */
export function hasDownloads(browserApi) {
  return (
    typeof browserApi !== 'undefined' &&
    typeof browserApi.downloads !== 'undefined' &&
    typeof browserApi.downloads.download === 'function'
  );
}

/**
 * Returns true if the current browser exposes the bookmarks API.
 * @param {typeof browser} browserApi
 * @returns {boolean}
 */
export function hasBookmarks(browserApi) {
  return (
    typeof browserApi !== 'undefined' &&
    typeof browserApi.bookmarks !== 'undefined' &&
    typeof browserApi.bookmarks.create === 'function'
  );
}
