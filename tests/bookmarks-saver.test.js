import { describe, it, expect, vi, beforeEach } from 'vitest';
import { buildSession, NO_GROUP_ID } from '../src/lib/session-model.js';
import { saveSessionToBookmarks, wrapBookmarksError } from '../src/lib/bookmarks-saver.js';

const FIXED_NOW = new Date('2026-08-26T13:04:00-04:00');

function makeSampleSession() {
  const rawTabs = [
    { id: 1, url: 'https://a.com', title: 'A', active: true, pinned: false, index: 0, groupId: 100, windowId: 1 },
    { id: 2, url: 'https://b.com', title: 'B', active: false, pinned: false, index: 1, groupId: NO_GROUP_ID, windowId: 1 },
    { id: 3, url: 'https://c.com', title: 'C', active: false, pinned: true, index: 2, groupId: 100, windowId: 1 },
    { id: 4, url: 'https://d.com', title: 'D', active: false, pinned: false, index: 3, groupId: NO_GROUP_ID, windowId: 1 },
  ];
  const rawGroups = [{ id: 100, title: 'Work', color: 'blue', windowId: 1 }];
  return buildSession({ rawTabs, rawGroups, windowId: 1, now: FIXED_NOW });
}

/**
 * A minimal fake of browser.bookmarks that hands out incrementing ids and
 * records every create() call for later inspection, without needing
 * vi.mock() module interception (bookmarks-saver.js takes the API as a
 * plain parameter, by design).
 */
function makeFakeBookmarksApi() {
  let nextId = 1;
  const calls = [];
  const create = vi.fn(async (details) => {
    const id = String(nextId++);
    calls.push({ id, ...details });
    return { id };
  });
  const removeTree = vi.fn(async () => {});
  return { create, removeTree, calls };
}

describe('saveSessionToBookmarks', () => {
  let bookmarksApi;

  beforeEach(() => {
    bookmarksApi = makeFakeBookmarksApi();
  });

  it('creates a top-level folder using the provided session name', async () => {
    const session = makeSampleSession();
    await saveSessionToBookmarks(session, bookmarksApi, { sessionName: 'My Session' });

    const topFolderCall = bookmarksApi.calls[0];
    expect(topFolderCall.title).toBe('My Session');
    expect(topFolderCall.url).toBeUndefined();
  });

  it('falls back to a default folder title when sessionName is omitted', async () => {
    const session = makeSampleSession();
    await saveSessionToBookmarks(session, bookmarksApi);
    expect(bookmarksApi.calls[0].title).toBe('Tab Session');
  });

  it('passes parentFolderId through to the top-level folder create call when provided', async () => {
    const session = makeSampleSession();
    await saveSessionToBookmarks(session, bookmarksApi, { parentFolderId: 'unfiled_____' });
    expect(bookmarksApi.calls[0].parentId).toBe('unfiled_____');
  });

  it('omits parentId on the top-level folder when parentFolderId is not provided', async () => {
    const session = makeSampleSession();
    await saveSessionToBookmarks(session, bookmarksApi);
    expect(bookmarksApi.calls[0].parentId).toBeUndefined();
  });

  it('creates one sub-folder per non-empty group, nested under the top-level folder', async () => {
    const session = makeSampleSession();
    const { topFolderId, groupFolderIds } = await saveSessionToBookmarks(session, bookmarksApi, {
      sessionName: 'My Session',
    });

    const groupFolderCall = bookmarksApi.calls.find((c) => c.title === 'Work');
    expect(groupFolderCall).toBeDefined();
    expect(groupFolderCall.parentId).toBe(topFolderId);
    expect(groupFolderIds[100]).toBe(groupFolderCall.id);
  });

  it('creates a bookmark for each tab in a group, nested under that group folder', async () => {
    const session = makeSampleSession();
    const { groupFolderIds } = await saveSessionToBookmarks(session, bookmarksApi);

    const aBookmark = bookmarksApi.calls.find((c) => c.url === 'https://a.com');
    const cBookmark = bookmarksApi.calls.find((c) => c.url === 'https://c.com');

    expect(aBookmark.parentId).toBe(groupFolderIds[100]);
    expect(aBookmark.title).toBe('A');
    expect(cBookmark.parentId).toBe(groupFolderIds[100]);
  });

  it('creates ungrouped tab bookmarks directly under the top-level folder', async () => {
    const session = makeSampleSession();
    const { topFolderId } = await saveSessionToBookmarks(session, bookmarksApi);

    const bBookmark = bookmarksApi.calls.find((c) => c.url === 'https://b.com');
    const dBookmark = bookmarksApi.calls.find((c) => c.url === 'https://d.com');

    expect(bBookmark.parentId).toBe(topFolderId);
    expect(dBookmark.parentId).toBe(topFolderId);
  });

  it('creates group tabs before ungrouped tabs, and preserves within-list order', async () => {
    const session = makeSampleSession();
    await saveSessionToBookmarks(session, bookmarksApi);

    const urlOrder = bookmarksApi.calls.filter((c) => c.url).map((c) => c.url);
    // Group "Work" tabs (A, C) created before ungrouped tabs (B, D); within
    // each bucket, original tab order (by index) is preserved.
    expect(urlOrder).toEqual(['https://a.com', 'https://c.com', 'https://b.com', 'https://d.com']);
  });

  it('skips creating a folder for empty groups', async () => {
    const rawGroups = [{ id: 200, title: 'Empty', color: 'grey', windowId: 1 }];
    const session = buildSession({ rawTabs: [], rawGroups, windowId: 1, now: FIXED_NOW });

    await saveSessionToBookmarks(session, bookmarksApi);

    const emptyFolderCall = bookmarksApi.calls.find((c) => c.title === 'Empty');
    expect(emptyFolderCall).toBeUndefined();
  });

  it('handles a session with zero tabs and zero groups without error', async () => {
    const session = buildSession({ rawTabs: [], rawGroups: [], windowId: 1, now: FIXED_NOW });
    const result = await saveSessionToBookmarks(session, bookmarksApi, { sessionName: 'Empty' });

    expect(result.topFolderId).toBeDefined();
    // Only the top-level folder create call should have happened.
    expect(bookmarksApi.calls).toHaveLength(1);
  });

  it('returns the top folder id and a map of group id -> folder id', async () => {
    const session = makeSampleSession();
    const result = await saveSessionToBookmarks(session, bookmarksApi);

    expect(typeof result.topFolderId).toBe('string');
    expect(result.groupFolderIds).toEqual({ 100: expect.any(String) });
  });

  it('calls bookmarksApi.create sequentially, not concurrently, for deterministic ordering', async () => {
    const session = makeSampleSession();
    const callOrderSnapshotAtEachCreate = [];

    bookmarksApi.create.mockImplementation(async (details) => {
      callOrderSnapshotAtEachCreate.push(details.title ?? details.url);
      return { id: String(callOrderSnapshotAtEachCreate.length) };
    });

    await saveSessionToBookmarks(session, bookmarksApi, { sessionName: 'My Session' });

    expect(callOrderSnapshotAtEachCreate).toEqual(['My Session', 'Work', 'A', 'C', 'B', 'D']);
  });
});

describe('saveSessionToBookmarks — create-on-save new folder', () => {
  let bookmarksApi;

  beforeEach(() => {
    bookmarksApi = makeFakeBookmarksApi();
  });

  it('creates the new folder FIRST, before the session top-level folder', async () => {
    const session = makeSampleSession();
    await saveSessionToBookmarks(session, bookmarksApi, {
      sessionName: 'My Session',
      newFolderName: 'Work Backups',
    });

    expect(bookmarksApi.calls[0].title).toBe('Work Backups');
    expect(bookmarksApi.calls[1].title).toBe('My Session');
  });

  it('nests the new folder under parentFolderId when both are given', async () => {
    const session = makeSampleSession();
    await saveSessionToBookmarks(session, bookmarksApi, {
      sessionName: 'My Session',
      parentFolderId: 'existing-folder-id',
      newFolderName: 'Work Backups',
    });

    const newFolderCall = bookmarksApi.calls.find((c) => c.title === 'Work Backups');
    expect(newFolderCall.parentId).toBe('existing-folder-id');
  });

  it('creates the new folder at top level when parentFolderId is absent', async () => {
    const session = makeSampleSession();
    await saveSessionToBookmarks(session, bookmarksApi, {
      sessionName: 'My Session',
      newFolderName: 'Work Backups',
    });

    const newFolderCall = bookmarksApi.calls.find((c) => c.title === 'Work Backups');
    expect(newFolderCall.parentId).toBeUndefined();
  });

  it('uses the NEW folder\'s real id as the session top-level folder\'s parent', async () => {
    const session = makeSampleSession();
    await saveSessionToBookmarks(session, bookmarksApi, {
      sessionName: 'My Session',
      newFolderName: 'Work Backups',
    });

    const newFolderCall = bookmarksApi.calls.find((c) => c.title === 'Work Backups');
    const sessionFolderCall = bookmarksApi.calls.find((c) => c.title === 'My Session');
    expect(sessionFolderCall.parentId).toBe(newFolderCall.id);
  });

  it('returns newFolderId in the result when a new folder was created', async () => {
    const session = makeSampleSession();
    const result = await saveSessionToBookmarks(session, bookmarksApi, {
      sessionName: 'My Session',
      newFolderName: 'Work Backups',
    });

    const newFolderCall = bookmarksApi.calls.find((c) => c.title === 'Work Backups');
    expect(result.newFolderId).toBe(newFolderCall.id);
  });

  it('omits newFolderId from the result entirely when no new folder was requested', async () => {
    const session = makeSampleSession();
    const result = await saveSessionToBookmarks(session, bookmarksApi, { sessionName: 'My Session' });

    expect('newFolderId' in result).toBe(false);
  });

  it('behaves exactly as before (unchanged) when newFolderName is absent, even with parentFolderId set', async () => {
    const session = makeSampleSession();
    await saveSessionToBookmarks(session, bookmarksApi, {
      sessionName: 'My Session',
      parentFolderId: 'existing-folder-id',
    });

    // Only ONE folder-creation call before any group/tab calls: the
    // session top-level folder itself, directly under the existing id —
    // no extra new-folder creation happened.
    expect(bookmarksApi.calls[0].title).toBe('My Session');
    expect(bookmarksApi.calls[0].parentId).toBe('existing-folder-id');
  });
});

describe('wrapBookmarksError', () => {
  it('produces an actionable message rather than passing the raw browser error through', () => {
    const original = new Error('Unknown error.');
    const wrapped = wrapBookmarksError('create the "Work" folder', original);

    expect(wrapped).toBeInstanceOf(Error);
    expect(wrapped.message).toMatch(/^Couldn't create the "Work" folder here/);
    expect(wrapped.message).toMatch(/may not support new bookmarks/i);
    expect(wrapped.message).toMatch(/try a different folder/i);
  });

  it('includes the ORIGINAL browser message inline, so nothing is silently lost', () => {
    const original = new Error('Unknown error.');
    const wrapped = wrapBookmarksError('create the "Pinboard Test" folder', original);

    expect(wrapped.message).toContain('Unknown error.');
  });

  it('preserves the original error via .cause for logging purposes', () => {
    const original = new Error('Unknown error.');
    const wrapped = wrapBookmarksError('create the "Work" folder', original);

    expect(wrapped.cause).toBe(original);
  });

  it('handles a rejection that is a plain string rather than an Error object', () => {
    const wrapped = wrapBookmarksError('save the bookmark "Example"', 'boom');

    expect(wrapped.message).toContain('boom');
    expect(wrapped.cause).toBe('boom');
  });

  it('handles a rejection that is undefined/missing entirely, without throwing', () => {
    const wrapped = wrapBookmarksError('create the "Work" folder', undefined);

    expect(wrapped).toBeInstanceOf(Error);
    expect(wrapped.message).toContain('undefined');
  });

  it('handles a rejection object with no .message property at all', () => {
    const original = { code: 'SOME_CODE' };
    const wrapped = wrapBookmarksError('create the "Work" folder', original);

    // Falls through to String(originalError) -> "[object Object]" rather
    // than crashing on a missing .message.
    expect(wrapped.message).toContain('[object Object]');
    expect(wrapped.cause).toBe(original);
  });

  it('embeds the given action description verbatim in the message', () => {
    const wrapped = wrapBookmarksError('save the bookmark "My Tab Title"', new Error('x'));
    expect(wrapped.message).toContain('save the bookmark "My Tab Title"');
  });
});

describe('saveSessionToBookmarks — wraps bookmarksApi.create() failures', () => {
  let bookmarksApi;

  beforeEach(() => {
    bookmarksApi = makeFakeBookmarksApi();
  });

  it('wraps a failure creating the session\'s top-level folder', async () => {
    bookmarksApi.create.mockRejectedValueOnce(new Error('Unknown error.'));

    const session = makeSampleSession();
    await expect(saveSessionToBookmarks(session, bookmarksApi, { sessionName: 'My Session' }))
      .rejects.toThrow(/Couldn't create the "My Session" folder here/);
  });

  it('wraps a failure creating a GROUP folder (top-level folder itself succeeded)', async () => {
    // First call (top-level folder) succeeds; second call (the "Work" group
    // folder) is the one that fails — simulates a Pinboard-like parent that
    // accepts a top-level folder fine but rejects when the group sub-folder
    // create happens to target the same underlying trouble spot.
    let callCount = 0;
    bookmarksApi.create.mockImplementation(async () => {
      callCount++;
      if (callCount === 2) {
        throw new Error('Unknown error.');
      }
      return { id: String(callCount) };
    });

    const session = makeSampleSession();
    await expect(saveSessionToBookmarks(session, bookmarksApi, { sessionName: 'My Session' }))
      .rejects.toThrow(/Couldn't create the "Work" folder here/);
  });

  it('wraps a failure creating an individual tab bookmark', async () => {
    // Fail on the very first tab-bookmark create call specifically (a url
    // is present), not any of the folder-creation calls.
    bookmarksApi.create.mockImplementation(async (details) => {
      if (details.url) {
        throw new Error('Unknown error.');
      }
      return { id: 'ok' };
    });

    const session = makeSampleSession();
    await expect(saveSessionToBookmarks(session, bookmarksApi, { sessionName: 'My Session' }))
      .rejects.toThrow(/Couldn't save the bookmark ".+" here/);
  });

  it('wraps a failure creating a brand-new folder (create-on-save path)', async () => {
    bookmarksApi.create.mockRejectedValueOnce(new Error('Unknown error.'));

    const session = makeSampleSession();
    await expect(
      saveSessionToBookmarks(session, bookmarksApi, {
        sessionName: 'My Session',
        newFolderName: 'Work Backups',
      })
    ).rejects.toThrow(/Couldn't create the "Work Backups" folder here/);
  });

  it('preserves the ORIGINAL browser error via .cause all the way out of saveSessionToBookmarks', async () => {
    const original = new Error('Unknown error.');
    bookmarksApi.create.mockRejectedValueOnce(original);

    const session = makeSampleSession();
    try {
      await saveSessionToBookmarks(session, bookmarksApi, { sessionName: 'My Session' });
      throw new Error('expected saveSessionToBookmarks to reject, but it resolved');
    } catch (err) {
      expect(err.cause).toBe(original);
    }
  });

  it('does NOT wrap/alter a successful save at all (only failures are touched)', async () => {
    const session = makeSampleSession();
    const result = await saveSessionToBookmarks(session, bookmarksApi, { sessionName: 'My Session' });

    expect(result.topFolderId).toBeDefined();
    expect(result.groupFolderIds).toBeDefined();
    expect(bookmarksApi.removeTree).not.toHaveBeenCalled();
  });
});

describe('saveSessionToBookmarks — rollback cleanup on mid-save failure', () => {
  let bookmarksApi;

  beforeEach(() => {
    bookmarksApi = makeFakeBookmarksApi();
  });

  it('does NOT call removeTree if creating the session top-level folder itself fails', async () => {
    bookmarksApi.create.mockRejectedValueOnce(new Error('Unknown error.'));

    const session = makeSampleSession();
    await expect(
      saveSessionToBookmarks(session, bookmarksApi, {
        sessionName: 'My Session',
        parentFolderId: 'existing-parent',
      })
    ).rejects.toThrow(/Couldn't create the "My Session" folder here/);

    expect(bookmarksApi.removeTree).not.toHaveBeenCalled();
  });

  it('removes the created top-level folder tree when a group folder or tab create fails mid-save', async () => {
    let callCount = 0;
    bookmarksApi.create.mockImplementation(async (details) => {
      callCount++;
      // Succeed on top-level folder (id '1') and group folder (id '2'), fail on first tab.
      if (details.url) {
        throw new Error('Write rejected mid-save');
      }
      return { id: String(callCount) };
    });

    const session = makeSampleSession();
    await expect(saveSessionToBookmarks(session, bookmarksApi, { sessionName: 'My Session' }))
      .rejects.toThrow(/Couldn't save the bookmark ".+" here/);

    expect(bookmarksApi.removeTree).toHaveBeenCalledTimes(1);
    expect(bookmarksApi.removeTree).toHaveBeenCalledWith('1');
  });

  it('removes the brand-new parent folder (and everything inside it) when create-on-save fails after creating it', async () => {
    let callCount = 0;
    bookmarksApi.create.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) return { id: 'new-parent-id' };
      throw new Error('Top folder rejected');
    });

    const session = makeSampleSession();
    await expect(
      saveSessionToBookmarks(session, bookmarksApi, {
        sessionName: 'My Session',
        newFolderName: 'Work Backups',
      })
    ).rejects.toThrow(/Couldn't create the "My Session" folder here/);

    expect(bookmarksApi.removeTree).toHaveBeenCalledTimes(1);
    expect(bookmarksApi.removeTree).toHaveBeenCalledWith('new-parent-id');
  });

  it('preserves and rethrows the original wrapped create error even if removeTree rejects', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const original = new Error('Root cause write failure');
      let callCount = 0;
      bookmarksApi.create.mockImplementation(async () => {
        callCount++;
        if (callCount === 1) return { id: 'top-id' };
        throw original;
      });
      bookmarksApi.removeTree.mockRejectedValueOnce(new Error('Rollback failed too'));

      const session = makeSampleSession();
      try {
        await saveSessionToBookmarks(session, bookmarksApi, { sessionName: 'My Session' });
        throw new Error('expected saveSessionToBookmarks to reject');
      } catch (err) {
        expect(err.message).toContain('Root cause write failure');
        expect(err.cause).toBe(original);
        expect(bookmarksApi.removeTree).toHaveBeenCalledWith('top-id');
        expect(warnSpy).toHaveBeenCalled();
      }
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('still throws cleanly if bookmarksApi has no removeTree method', async () => {
    const minimalApi = {
      create: vi.fn()
        .mockResolvedValueOnce({ id: 'top-id' })
        .mockRejectedValueOnce(new Error('Mid-save error')),
    };

    const session = makeSampleSession();
    await expect(saveSessionToBookmarks(session, minimalApi, { sessionName: 'My Session' }))
      .rejects.toThrow(/Mid-save error/);
  });
});
