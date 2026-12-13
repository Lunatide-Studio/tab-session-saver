/**
 * session-model.js
 *
 * Pure data-transformation logic for Tab Session Saver.
 * No browser API calls here on purpose — this module just shapes raw
 * browser.tabs / browser.tabGroups query results into a clean, predictable
 * "Session" object that the bookmarks-saver and html-exporter modules consume.
 *
 * Keeping this free of extension-API calls (chrome.tabs, browser.tabs, etc.)
 * means it can be unit tested with plain objects, no mocking required.
 */

/** Sentinel used by the browser tab APIs (Chrome/Opera) for "no group". */
export const NO_GROUP_ID = -1;

/**
 * @typedef {Object} RawTab
 * @property {number} id
 * @property {string} url
 * @property {string} [title]
 * @property {string} [favIconUrl]
 * @property {boolean} active
 * @property {boolean} pinned
 * @property {boolean} [discarded]
 * @property {number} index
 * @property {number} [groupId]   // Chrome/Opera only; absent on Firefox
 * @property {number} windowId
 */

/**
 * @typedef {Object} RawGroup
 * @property {number} id
 * @property {string} [title]
 * @property {string} [color]
 * @property {number} windowId
 */

/**
 * @typedef {Object} SessionTab
 * @property {number} id
 * @property {string} url
 * @property {string} title
 * @property {string|null} favIconUrl
 * @property {boolean} active
 * @property {boolean} pinned
 * @property {boolean} discarded
 * @property {number} index
 * @property {number} groupId        // NO_GROUP_ID if ungrouped
 */

/**
 * @typedef {Object} SessionGroup
 * @property {number} id
 * @property {string} title
 * @property {string|null} color
 * @property {SessionTab[]} tabs
 */

/**
 * @typedef {Object} Session
 * @property {string} capturedAt     // ISO timestamp
 * @property {number} windowId
 * @property {boolean} groupsSupported  // false when the browser has no tabGroups API
 * @property {SessionGroup[]} groups
 * @property {SessionTab[]} ungroupedTabs
 * @property {SessionTab[]} allTabs   // flat list, original tab order preserved
 */

/**
 * Fallback title for a group that has no title set.
 * @param {number} position 1-based position among groups, for a stable, friendly label.
 */
function defaultGroupTitle(position) {
  return `Group ${position}`;
}

/**
 * Normalize a single raw tab (as returned by browser.tabs.query) into a SessionTab.
 * @param {RawTab} rawTab
 * @returns {SessionTab}
 */
export function normalizeTab(rawTab) {
  return {
    id: rawTab.id,
    url: rawTab.url ?? '',
    title: rawTab.title && rawTab.title.length > 0 ? rawTab.title : rawTab.url ?? 'Untitled tab',
    favIconUrl: rawTab.favIconUrl ?? null,
    active: Boolean(rawTab.active),
    pinned: Boolean(rawTab.pinned),
    discarded: Boolean(rawTab.discarded),
    index: typeof rawTab.index === 'number' ? rawTab.index : 0,
    // Firefox tabs won't have groupId at all; treat that as ungrouped.
    groupId: typeof rawTab.groupId === 'number' ? rawTab.groupId : NO_GROUP_ID,
  };
}

/**
 * Normalize a single raw group (as returned by browser.tabGroups.query) into a SessionGroup shell.
 * Tabs are attached later by buildSession.
 * @param {RawGroup} rawGroup
 * @param {number} position 1-based position among all groups in this window (for default titles)
 * @returns {Omit<SessionGroup, 'tabs'>}
 */
export function normalizeGroup(rawGroup, position) {
  return {
    id: rawGroup.id,
    title: rawGroup.title && rawGroup.title.length > 0 ? rawGroup.title : defaultGroupTitle(position),
    color: rawGroup.color ?? null,
  };
}

/**
 * Build a full Session object from raw browser API results.
 *
 * @param {Object} params
 * @param {RawTab[]} params.rawTabs        result of browser.tabs.query({ currentWindow: true })
 * @param {RawGroup[]} [params.rawGroups]  result of browser.tabGroups.query({ windowId }), or
 *                                         omitted/empty on browsers without tab-group support
 * @param {boolean} [params.groupsSupported] explicitly flag when the current browser has no
 *                                            tabGroups API at all, so the UI can explain the
 *                                            degraded behavior rather than it just looking empty.
 * @param {number} params.windowId
 * @param {Date|string} [params.now] injectable clock for deterministic tests; defaults to `new Date()`
 * @returns {Session}
 */
export function buildSession({ rawTabs, rawGroups = [], groupsSupported = true, windowId, now }) {
  const capturedAt = now instanceof Date ? now.toISOString() : now ?? new Date().toISOString();

  const normalizedTabs = (rawTabs ?? [])
    .map(normalizeTab)
    // Preserve original on-screen tab order.
    .sort((a, b) => a.index - b.index);

  const groupShells = (rawGroups ?? []).map((g, i) => normalizeGroup(g, i + 1));

  /** @type {Map<number, SessionGroup>} */
  const groupsById = new Map(groupShells.map((g) => [g.id, { ...g, tabs: [] }]));

  const ungroupedTabs = [];

  for (const tab of normalizedTabs) {
    if (tab.groupId !== NO_GROUP_ID && groupsById.has(tab.groupId)) {
      groupsById.get(tab.groupId).tabs.push(tab);
    } else {
      ungroupedTabs.push(tab);
    }
  }

  // Keep groups in a stable order: the order they were returned by tabGroups.query,
  // which Chrome/Opera return in on-screen left-to-right order.
  const groups = groupShells.map((g) => groupsById.get(g.id));

  return {
    capturedAt,
    windowId,
    groupsSupported: Boolean(groupsSupported),
    groups,
    ungroupedTabs,
    allTabs: normalizedTabs,
  };
}

/**
 * Convenience helper: total tab count in a session, grouped + ungrouped.
 * @param {Session} session
 */
export function countTabs(session) {
  return session.allTabs.length;
}

/**
 * Convenience helper: total group count in a session.
 * @param {Session} session
 */
export function countGroups(session) {
  return session.groups.length;
}

/** Matches the trailing `YYYY-MM-DD_HH-MM` timestamp defaultSessionName appends,
 * so extractSessionNamePrefix() can strip it back off. Anchored to the end of
 * the string, with the timestamp's preceding whitespace included in the match. */
const TIMESTAMP_SUFFIX_PATTERN = /\s+\d{4}-\d{2}-\d{2}_\d{2}-\d{2}$/;

/**
 * Produce a human-friendly default name for a saved session, e.g. for the
 * bookmarks folder title or the suggested HTML filename (without extension).
 * @param {Session} session
 * @param {Object} [options]
 * @param {string} [options.prefix] user's preferred prefix (see
 *   src/lib/preferences.js); falls back to "Tab Session" when omitted, same
 *   as this function's original hardcoded default.
 */
export function defaultSessionName(session, options = {}) {
  const prefix = options.prefix?.trim() || 'Tab Session';
  const d = new Date(session.capturedAt);
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}`;
  return `${prefix} ${stamp}`;
}

/**
 * Given a session name the user actually typed/edited (which may or may not
 * still have the auto-generated timestamp suffix on it), derive the prefix
 * worth remembering for next time.
 *
 * - "Work Backup 2026-08-26_23-04" -> "Work Backup" (timestamp stripped)
 * - "Work Backup"                  -> "Work Backup" (no timestamp to strip,
 *                                      user fully replaced the default)
 * - "  "  / ""                      -> null (nothing worth remembering)
 *
 * @param {string} typedName
 * @returns {string|null}
 */
export function extractSessionNamePrefix(typedName) {
  const trimmed = typeof typedName === 'string' ? typedName.trim() : '';
  if (trimmed.length === 0) return null;
  return trimmed.replace(TIMESTAMP_SUFFIX_PATTERN, '') || trimmed;
}
