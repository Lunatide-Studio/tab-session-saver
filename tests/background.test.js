import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * webextension-polyfill exports a single default `browser` object. We mock
 * the whole module so background.js's `import browser from 'webextension-polyfill'`
 * resolves to a controllable fake, without needing a real browser environment.
 *
 * vi.mock is hoisted, so we build the mock shape inline here and reset/
 * reconfigure its behavior per-test in beforeEach.
 *
 * NOTE: no `windows: { getCurrent }` here on purpose — background.js no
 * longer calls that API at all (see resolveCurrentWindowId's own doc
 * comment for why: windows.getCurrent() resolves relative to the calling
 * context, and a background service worker has no "current window" of its
 * own, which caused a real bug confirmed in Chrome — captureCurrentWindowSession
 * silently captured the WRONG window, sometimes one with a single tab,
 * with no error at all). It now resolves the window via
 * browser.tabs.query({ active: true, currentWindow: true }) instead, which
 * IS just `tabs.query`, so only that mock is needed.
 */
vi.mock('webextension-polyfill', () => {
  return {
    default: {
      tabs: { query: vi.fn() },
      tabGroups: { query: vi.fn() },
      bookmarks: { getTree: vi.fn(), create: vi.fn() },
      runtime: { onMessage: { addListener: vi.fn() } },
    },
  };
});

// Import the mocked module and the module under test *after* vi.mock is registered.
import browser from 'webextension-polyfill';
import {
  MSG_CAPTURE_SESSION,
  MSG_SAVE_TO_BOOKMARKS,
  MSG_LIST_BOOKMARK_FOLDERS,
  isTabGroupsSupported,
  captureCurrentWindowSession,
  handleMessage,
} from '../src/background/background.js';

/**
 * Wires browser.tabs.query so the FIRST call (resolveCurrentWindowId's own
 * `{ active: true, currentWindow: true }` lookup) resolves to a single
 * active tab in the given window, and every SUBSEQUENT call (queryTabs'
 * `{ windowId }` lookup) resolves to the real tab list for that window.
 * Mirrors real-browser behavior: two different query shapes, two
 * different (but consistent) result sets from the same window.
 *
 * @param {number} windowId
 * @param {object[]} tabsInWindow full tab list queryTabs should see
 */
function wireTabsQuery(windowId, tabsInWindow) {
  const activeTab = tabsInWindow.find((t) => t.active) ?? { ...tabsInWindow[0], windowId };
  browser.tabs.query.mockImplementation(async (queryInfo) => {
    if (queryInfo?.active && queryInfo?.currentWindow) {
      return [activeTab];
    }
    if (typeof queryInfo?.windowId === 'number') {
      return tabsInWindow;
    }
    return [];
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  // Restore a "fully supported" default shape between tests; individual
  // tests override this when they need to simulate Firefox-style absence.
  browser.tabGroups.query = vi.fn().mockResolvedValue([]);
});

describe('isTabGroupsSupported', () => {
  it('returns true when browser.tabGroups.query is a function', () => {
    browser.tabGroups.query = vi.fn();
    expect(isTabGroupsSupported()).toBe(true);
  });

  it('returns false when browser.tabGroups is undefined (Firefox without the API)', () => {
    const original = browser.tabGroups;
    browser.tabGroups = undefined;
    expect(isTabGroupsSupported()).toBe(false);
    browser.tabGroups = original;
  });

  it('returns false when browser.tabGroups exists but .query is not a function', () => {
    const original = browser.tabGroups;
    browser.tabGroups = {};
    expect(isTabGroupsSupported()).toBe(false);
    browser.tabGroups = original;
  });
});

describe('captureCurrentWindowSession', () => {
  it('resolves the window via the ACTIVE tab, then queries tabs and groups for that window', async () => {
    wireTabsQuery(42, [
      { id: 1, url: 'https://a.com', title: 'A', active: true, pinned: false, index: 0, groupId: -1, windowId: 42 },
    ]);
    browser.tabGroups.query.mockResolvedValue([]);

    const { session, groupsSupported } = await captureCurrentWindowSession();

    expect(browser.tabs.query).toHaveBeenCalledWith({ active: true, currentWindow: true });
    expect(browser.tabs.query).toHaveBeenCalledWith({ windowId: 42 });
    expect(browser.tabGroups.query).toHaveBeenCalledWith({ windowId: 42 });
    expect(session.windowId).toBe(42);
    expect(session.allTabs).toHaveLength(1);
    expect(groupsSupported).toBe(true);
  });

  it('captures EVERY tab in the window, not just the active one (regression: real Chrome bug where only 1 tab was captured)', async () => {
    // Mirrors the real-world report: 2 tabs in a "snow" group, 3 in a
    // "w3schools" group, 6 ungrouped, active tab is just one of the 11.
    const tabsInWindow = [
      { id: 101, url: 'https://snow1.com', title: 'Snow 1', active: false, pinned: false, index: 0, groupId: 1, windowId: 99 },
      { id: 102, url: 'https://snow2.com', title: 'Snow 2', active: false, pinned: false, index: 1, groupId: 1, windowId: 99 },
      { id: 103, url: 'https://w3s1.com', title: 'W3S 1', active: false, pinned: false, index: 2, groupId: 2, windowId: 99 },
      { id: 104, url: 'https://w3s2.com', title: 'W3S 2', active: true, pinned: false, index: 3, groupId: 2, windowId: 99 },
      { id: 105, url: 'https://w3s3.com', title: 'W3S 3', active: false, pinned: false, index: 4, groupId: 2, windowId: 99 },
      { id: 106, url: 'https://u1.com', title: 'U1', active: false, pinned: false, index: 5, groupId: -1, windowId: 99 },
      { id: 107, url: 'https://u2.com', title: 'U2', active: false, pinned: false, index: 6, groupId: -1, windowId: 99 },
      { id: 108, url: 'https://u3.com', title: 'U3', active: false, pinned: false, index: 7, groupId: -1, windowId: 99 },
      { id: 109, url: 'https://u4.com', title: 'U4', active: false, pinned: false, index: 8, groupId: -1, windowId: 99 },
      { id: 110, url: 'https://u5.com', title: 'U5', active: false, pinned: false, index: 9, groupId: -1, windowId: 99 },
      { id: 111, url: 'https://u6.com', title: 'U6', active: false, pinned: false, index: 10, groupId: -1, windowId: 99 },
    ];
    wireTabsQuery(99, tabsInWindow);
    browser.tabGroups.query.mockResolvedValue([
      { id: 1, title: 'snow', color: 'blue', windowId: 99 },
      { id: 2, title: 'w3schools', color: 'green', windowId: 99 },
    ]);

    const { session } = await captureCurrentWindowSession();

    expect(session.allTabs).toHaveLength(11);
    expect(session.groups).toHaveLength(2);
    expect(session.groups.find((g) => g.title === 'snow').tabs).toHaveLength(2);
    expect(session.groups.find((g) => g.title === 'w3schools').tabs).toHaveLength(3);
    expect(session.ungroupedTabs).toHaveLength(6);
  });

  it('skips tabGroups.query entirely when the API is unsupported, and marks groupsSupported: false', async () => {
    const originalGroups = browser.tabGroups;
    browser.tabGroups = undefined; // simulate Firefox without tabGroups

    wireTabsQuery(7, []);

    const { session, groupsSupported } = await captureCurrentWindowSession();

    expect(groupsSupported).toBe(false);
    expect(session.groups).toHaveLength(0);

    browser.tabGroups = originalGroups;
  });

  it('degrades gracefully (empty groups) when tabGroups.query throws, without failing the capture', async () => {
    wireTabsQuery(9, [
      { id: 1, url: 'https://a.com', title: 'A', active: true, pinned: false, index: 0, groupId: -1, windowId: 9 },
    ]);
    browser.tabGroups.query.mockRejectedValue(new Error('boom'));

    const { session } = await captureCurrentWindowSession();

    expect(session.allTabs).toHaveLength(1);
    expect(session.groups).toHaveLength(0);
  });

  it('propagates a failure resolving the current window (no silent swallow, and no silent wrong-window fallback)', async () => {
    browser.tabs.query.mockResolvedValue([]); // no active tab found at all
    await expect(captureCurrentWindowSession()).rejects.toThrow(/could not determine the current window/);
  });
});

describe('handleMessage', () => {
  it('ignores messages that are missing entirely', () => {
    expect(handleMessage(undefined)).toBeUndefined();
  });

  it('ignores messages with an unrelated type', () => {
    expect(handleMessage({ type: 'some-other-message' })).toBeUndefined();
  });

  it('returns { ok: true, session } for a successful capture', async () => {
    wireTabsQuery(1, []);
    browser.tabGroups.query.mockResolvedValue([]);

    const result = await handleMessage({ type: MSG_CAPTURE_SESSION });

    expect(result.ok).toBe(true);
    expect(result.session).toBeDefined();
    expect(result.session.allTabs).toEqual([]);
  });

  it('returns { ok: false, error } when the capture throws', async () => {
    browser.tabs.query.mockResolvedValue([]); // no active tab -> resolveCurrentWindowId throws

    const result = await handleMessage({ type: MSG_CAPTURE_SESSION });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('could not determine the current window');
  });
});

describe('handleMessage — LIST_BOOKMARK_FOLDERS', () => {
  it('returns { ok: true, folders, tree } both derived from the same bookmarks.getTree() call', async () => {
    browser.bookmarks.getTree.mockResolvedValue([
      {
        id: '0',
        title: '',
        children: [
          { id: '1', title: 'Bookmarks bar', children: [] },
          { id: '2', title: 'Other bookmarks', children: [] },
        ],
      },
    ]);

    const result = await handleMessage({ type: MSG_LIST_BOOKMARK_FOLDERS });

    expect(result.ok).toBe(true);
    expect(result.folders.map((f) => f.title)).toEqual(['Bookmarks bar', 'Other bookmarks']);
    expect(result.tree).toEqual([
      { id: '1', title: 'Bookmarks bar', children: [] },
      { id: '2', title: 'Other bookmarks', children: [] },
    ]);
  });

  it('returns { ok: false, error } when bookmarks.getTree() throws', async () => {
    browser.bookmarks.getTree.mockRejectedValue(new Error('bookmarks unavailable'));

    const result = await handleMessage({ type: MSG_LIST_BOOKMARK_FOLDERS });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('bookmarks unavailable');
  });
});

describe('handleMessage — SAVE_TO_BOOKMARKS', () => {
  /**
   * Minimal fake matching bookmarks-saver.js's own test pattern: hands out
   * incrementing ids and records every create() call, without needing
   * vi.mock's return-value plumbing for each individual call.
   */
  function wireFakeBookmarksCreate() {
    let nextId = 1;
    browser.bookmarks.create.mockImplementation(async (details) => {
      const id = String(nextId++);
      return { id, ...details };
    });
  }

  const sampleSession = {
    capturedAt: '2026-08-26T13:04:00.000-04:00',
    windowId: 1,
    groupsSupported: true,
    groups: [],
    ungroupedTabs: [],
    allTabs: [],
  };

  it('returns { ok: false, error } when the payload has no session', async () => {
    const result = await handleMessage({ type: MSG_SAVE_TO_BOOKMARKS, payload: {} });
    expect(result.ok).toBe(false);
    expect(result.error).toContain('missing session');
  });

  it('returns { ok: true, topFolderId, groupFolderIds } for a successful save', async () => {
    wireFakeBookmarksCreate();

    const result = await handleMessage({
      type: MSG_SAVE_TO_BOOKMARKS,
      payload: { session: sampleSession, rootTitle: 'My Session' },
    });

    expect(result.ok).toBe(true);
    expect(result.topFolderId).toBeDefined();
    expect(result.groupFolderIds).toEqual({});
    expect(browser.bookmarks.create).toHaveBeenCalledWith({ title: 'My Session' });
  });

  it('passes parentFolderId through to bookmarks-saver.js unchanged', async () => {
    wireFakeBookmarksCreate();

    await handleMessage({
      type: MSG_SAVE_TO_BOOKMARKS,
      payload: { session: sampleSession, rootTitle: 'My Session', parentFolderId: 'existing-id' },
    });

    expect(browser.bookmarks.create).toHaveBeenCalledWith({ parentId: 'existing-id', title: 'My Session' });
  });

  it('passes newFolderName through, creating it before the session folder, and returns newFolderId', async () => {
    wireFakeBookmarksCreate();

    const result = await handleMessage({
      type: MSG_SAVE_TO_BOOKMARKS,
      payload: { session: sampleSession, rootTitle: 'My Session', newFolderName: 'Work Backups' },
    });

    expect(browser.bookmarks.create.mock.calls[0][0]).toEqual({ title: 'Work Backups' });
    expect(browser.bookmarks.create.mock.calls[1][0]).toMatchObject({ title: 'My Session' });
    expect(result.ok).toBe(true);
    expect(result.newFolderId).toBeDefined();
  });

  it('returns { ok: false, error } when bookmarks.create throws', async () => {
    browser.bookmarks.create.mockRejectedValue(new Error('bookmarks write failed'));

    const result = await handleMessage({
      type: MSG_SAVE_TO_BOOKMARKS,
      payload: { session: sampleSession, rootTitle: 'My Session' },
    });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('bookmarks write failed');
  });
});
