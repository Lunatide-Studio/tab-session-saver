import { describe, it, expect, vi } from 'vitest';
import {
  SESSION_NAME_PREFIX_KEY,
  DEFAULT_SESSION_NAME_PREFIX,
  LAST_PARENT_FOLDER_ID_KEY,
  loadSessionNamePrefix,
  saveSessionNamePrefix,
  loadLastParentFolderId,
  saveLastParentFolderId,
} from '../src/lib/preferences.js';

/**
 * Plain mock matching the shape of browser.storage.local — same
 * dependency-injection pattern used for bookmarks-saver.js's tests.
 */
function makeStorageMock(seed = {}) {
  let store = { ...seed };
  return {
    get: vi.fn(async (keys) => {
      if (typeof keys === 'string') {
        return keys in store ? { [keys]: store[keys] } : {};
      }
      return { ...store };
    }),
    set: vi.fn(async (obj) => {
      store = { ...store, ...obj };
    }),
    _dump: () => store,
  };
}

describe('loadSessionNamePrefix', () => {
  it('returns the default when nothing has been saved yet', async () => {
    const storage = makeStorageMock();
    expect(await loadSessionNamePrefix(storage)).toBe(DEFAULT_SESSION_NAME_PREFIX);
    expect(storage.get).toHaveBeenCalledWith(SESSION_NAME_PREFIX_KEY);
  });

  it('returns the saved prefix when one exists', async () => {
    const storage = makeStorageMock({ [SESSION_NAME_PREFIX_KEY]: 'Work Backup' });
    expect(await loadSessionNamePrefix(storage)).toBe('Work Backup');
  });

  it('falls back to the default when the stored value is an empty/whitespace string', async () => {
    const storage = makeStorageMock({ [SESSION_NAME_PREFIX_KEY]: '   ' });
    expect(await loadSessionNamePrefix(storage)).toBe(DEFAULT_SESSION_NAME_PREFIX);
  });

  it('falls back to the default when the stored value is not a string at all', async () => {
    const storage = makeStorageMock({ [SESSION_NAME_PREFIX_KEY]: 12345 });
    expect(await loadSessionNamePrefix(storage)).toBe(DEFAULT_SESSION_NAME_PREFIX);
  });

  it('falls back to the default (rather than throwing) when storage.get rejects', async () => {
    const storage = { get: vi.fn().mockRejectedValue(new Error('boom')) };
    expect(await loadSessionNamePrefix(storage)).toBe(DEFAULT_SESSION_NAME_PREFIX);
  });
});

describe('saveSessionNamePrefix', () => {
  it('persists a trimmed prefix under the expected key', async () => {
    const storage = makeStorageMock();
    await saveSessionNamePrefix(storage, '  Work Backup  ');
    expect(storage.set).toHaveBeenCalledWith({ [SESSION_NAME_PREFIX_KEY]: 'Work Backup' });
    expect(storage._dump()[SESSION_NAME_PREFIX_KEY]).toBe('Work Backup');
  });

  it('does not call storage.set for a blank/whitespace-only prefix', async () => {
    const storage = makeStorageMock();
    await saveSessionNamePrefix(storage, '   ');
    expect(storage.set).not.toHaveBeenCalled();
  });

  it('does not call storage.set for a non-string value', async () => {
    const storage = makeStorageMock();
    await saveSessionNamePrefix(storage, undefined);
    expect(storage.set).not.toHaveBeenCalled();
  });

  it('swallows a storage.set failure rather than throwing (never breaks the save flow)', async () => {
    const storage = { set: vi.fn().mockRejectedValue(new Error('quota exceeded')) };
    await expect(saveSessionNamePrefix(storage, 'Work Backup')).resolves.toBeUndefined();
  });
});

describe('loadLastParentFolderId', () => {
  it('returns null when nothing has been saved yet', async () => {
    const storage = makeStorageMock();
    expect(await loadLastParentFolderId(storage)).toBeNull();
    expect(storage.get).toHaveBeenCalledWith(LAST_PARENT_FOLDER_ID_KEY);
  });

  it('returns the saved folder id when one exists', async () => {
    const storage = makeStorageMock({ [LAST_PARENT_FOLDER_ID_KEY]: 'folder-42' });
    expect(await loadLastParentFolderId(storage)).toBe('folder-42');
  });

  it('returns null when the stored value is an empty/whitespace string', async () => {
    const storage = makeStorageMock({ [LAST_PARENT_FOLDER_ID_KEY]: '   ' });
    expect(await loadLastParentFolderId(storage)).toBeNull();
  });

  it('returns null when the stored value is not a string at all', async () => {
    const storage = makeStorageMock({ [LAST_PARENT_FOLDER_ID_KEY]: 42 });
    expect(await loadLastParentFolderId(storage)).toBeNull();
  });

  it('returns null (rather than throwing) when storage.get rejects', async () => {
    const storage = { get: vi.fn().mockRejectedValue(new Error('boom')) };
    expect(await loadLastParentFolderId(storage)).toBeNull();
  });
});

describe('saveLastParentFolderId', () => {
  it('persists a trimmed folder id under the expected key', async () => {
    const storage = makeStorageMock();
    await saveLastParentFolderId(storage, '  folder-42  ');
    expect(storage.set).toHaveBeenCalledWith({ [LAST_PARENT_FOLDER_ID_KEY]: 'folder-42' });
    expect(storage._dump()[LAST_PARENT_FOLDER_ID_KEY]).toBe('folder-42');
  });

  it('does not call storage.set for a blank/whitespace-only id', async () => {
    const storage = makeStorageMock();
    await saveLastParentFolderId(storage, '   ');
    expect(storage.set).not.toHaveBeenCalled();
  });

  it('does not call storage.set for a non-string value', async () => {
    const storage = makeStorageMock();
    await saveLastParentFolderId(storage, undefined);
    expect(storage.set).not.toHaveBeenCalled();
  });

  it('swallows a storage.set failure rather than throwing (never breaks the save flow)', async () => {
    const storage = { set: vi.fn().mockRejectedValue(new Error('quota exceeded')) };
    await expect(saveLastParentFolderId(storage, 'folder-42')).resolves.toBeUndefined();
  });
});
