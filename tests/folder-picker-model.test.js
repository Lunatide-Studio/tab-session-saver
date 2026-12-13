import { describe, it, expect } from 'vitest';
import {
  initialPickerState,
  selectExistingFolder,
  beginNewFolder,
  renamePendingFolder,
  cancelPendingFolder,
  isExistingSelection,
  isPendingNewFolder,
  resolveSaveTarget,
} from '../src/lib/folder-picker-model.js';

describe('initialPickerState', () => {
  it('starts as "existing" with the resolved preselected folder id', () => {
    expect(initialPickerState('folder-42')).toEqual({ kind: 'existing', folderId: 'folder-42' });
  });

  it('starts as "existing" with folderId null (top level) when nothing was preselected', () => {
    expect(initialPickerState(null)).toEqual({ kind: 'existing', folderId: null });
    expect(initialPickerState(undefined)).toEqual({ kind: 'existing', folderId: null });
  });
});

describe('selectExistingFolder', () => {
  it('produces an "existing" state for a given folder id', () => {
    expect(selectExistingFolder('folder-7')).toEqual({ kind: 'existing', folderId: 'folder-7' });
  });

  it('normalizes undefined to null ("top level")', () => {
    expect(selectExistingFolder(undefined)).toEqual({ kind: 'existing', folderId: null });
  });

  it('accepts an explicit null for "top level"', () => {
    expect(selectExistingFolder(null)).toEqual({ kind: 'existing', folderId: null });
  });
});

describe('beginNewFolder', () => {
  it('anchors the new folder under the currently selected existing folder', () => {
    const current = { kind: 'existing', folderId: 'folder-7' };
    expect(beginNewFolder(current, 'My New Folder')).toEqual({
      kind: 'pending-new',
      name: 'My New Folder',
      parentFolderId: 'folder-7',
    });
  });

  it('anchors the new folder at top level when nothing existing was selected', () => {
    const current = { kind: 'existing', folderId: null };
    expect(beginNewFolder(current, 'My New Folder')).toEqual({
      kind: 'pending-new',
      name: 'My New Folder',
      parentFolderId: null,
    });
  });

  it('preserves the ORIGINAL anchor if called again while already pending-new (defensive nesting case)', () => {
    const current = { kind: 'pending-new', name: 'First Attempt', parentFolderId: 'folder-7' };
    expect(beginNewFolder(current, 'Second Attempt')).toEqual({
      kind: 'pending-new',
      name: 'Second Attempt',
      parentFolderId: 'folder-7',
    });
  });
});

describe('renamePendingFolder', () => {
  it('updates the name of a pending-new folder', () => {
    const current = { kind: 'pending-new', name: 'Old Name', parentFolderId: 'folder-7' };
    expect(renamePendingFolder(current, 'New Name')).toEqual({
      kind: 'pending-new',
      name: 'New Name',
      parentFolderId: 'folder-7',
    });
  });

  it('is a no-op (returns state unchanged) when called against an "existing" state', () => {
    const current = { kind: 'existing', folderId: 'folder-7' };
    expect(renamePendingFolder(current, 'New Name')).toBe(current);
  });
});

describe('cancelPendingFolder', () => {
  it('reverts to the folder it was anchored under', () => {
    const current = { kind: 'pending-new', name: 'Draft', parentFolderId: 'folder-7' };
    expect(cancelPendingFolder(current)).toEqual({ kind: 'existing', folderId: 'folder-7' });
  });

  it('reverts to top level (folderId: null) if it was anchored there', () => {
    const current = { kind: 'pending-new', name: 'Draft', parentFolderId: null };
    expect(cancelPendingFolder(current)).toEqual({ kind: 'existing', folderId: null });
  });

  it('is a no-op when called against an "existing" state', () => {
    const current = { kind: 'existing', folderId: 'folder-7' };
    expect(cancelPendingFolder(current)).toBe(current);
  });
});

describe('isExistingSelection / isPendingNewFolder', () => {
  it('correctly identify an "existing" state', () => {
    const state = { kind: 'existing', folderId: 'folder-7' };
    expect(isExistingSelection(state)).toBe(true);
    expect(isPendingNewFolder(state)).toBe(false);
  });

  it('correctly identify a "pending-new" state', () => {
    const state = { kind: 'pending-new', name: 'Draft', parentFolderId: null };
    expect(isExistingSelection(state)).toBe(false);
    expect(isPendingNewFolder(state)).toBe(true);
  });
});

describe('resolveSaveTarget', () => {
  it('resolves an "existing" folder selection to { parentFolderId }', () => {
    const state = { kind: 'existing', folderId: 'folder-7' };
    expect(resolveSaveTarget(state)).toEqual({ ok: true, parentFolderId: 'folder-7' });
  });

  it('resolves "existing" with folderId null (top level) to parentFolderId: undefined, not null', () => {
    // Deliberately undefined, not null — matches bookmarks-saver.js's own
    // `parentId ? {...} : {...}` truthy check for "no parent given".
    const state = { kind: 'existing', folderId: null };
    const result = resolveSaveTarget(state);
    expect(result.ok).toBe(true);
    expect(result.parentFolderId).toBeUndefined();
    expect('parentFolderId' in result).toBe(true);
  });

  it('resolves a "pending-new" folder to { newFolderName, parentFolderId }', () => {
    const state = { kind: 'pending-new', name: 'Work Backup', parentFolderId: 'folder-7' };
    expect(resolveSaveTarget(state)).toEqual({
      ok: true,
      newFolderName: 'Work Backup',
      parentFolderId: 'folder-7',
    });
  });

  it('trims whitespace from a pending-new folder name', () => {
    const state = { kind: 'pending-new', name: '  Work Backup  ', parentFolderId: null };
    const result = resolveSaveTarget(state);
    expect(result.newFolderName).toBe('Work Backup');
  });

  it('resolves a pending-new folder anchored at top level with parentFolderId: undefined', () => {
    const state = { kind: 'pending-new', name: 'Work Backup', parentFolderId: null };
    const result = resolveSaveTarget(state);
    expect(result.parentFolderId).toBeUndefined();
  });

  it('returns ok: false for a blank pending-new folder name', () => {
    const state = { kind: 'pending-new', name: '   ', parentFolderId: null };
    const result = resolveSaveTarget(state);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/empty/i);
  });

  it('returns ok: false for a missing/non-string pending-new folder name', () => {
    const state = { kind: 'pending-new', name: undefined, parentFolderId: null };
    const result = resolveSaveTarget(state);
    expect(result.ok).toBe(false);
  });

  it('returns ok: false for an unrecognized state kind rather than throwing', () => {
    const result = resolveSaveTarget({ kind: 'something-else' });
    expect(result.ok).toBe(false);
    expect(result.error).toContain('something-else');
  });

  it('returns ok: false for a completely missing state rather than throwing', () => {
    expect(resolveSaveTarget(undefined).ok).toBe(false);
    expect(resolveSaveTarget(null).ok).toBe(false);
  });
});

describe('end-to-end state transitions (a realistic sequence)', () => {
  it('walks: initial -> select folder -> begin new folder -> rename -> resolve', () => {
    let state = initialPickerState('work-folder-id');
    expect(isExistingSelection(state)).toBe(true);

    state = selectExistingFolder('research-folder-id');
    expect(state.folderId).toBe('research-folder-id');

    state = beginNewFolder(state, 'Draft Name');
    expect(isPendingNewFolder(state)).toBe(true);
    expect(state.parentFolderId).toBe('research-folder-id');

    state = renamePendingFolder(state, 'Final Name');
    expect(state.name).toBe('Final Name');

    const resolved = resolveSaveTarget(state);
    expect(resolved).toEqual({
      ok: true,
      newFolderName: 'Final Name',
      parentFolderId: 'research-folder-id',
    });
  });

  it('walks: begin new folder -> cancel -> back to the original existing selection', () => {
    let state = selectExistingFolder('research-folder-id');
    state = beginNewFolder(state, 'Draft Name');
    state = cancelPendingFolder(state);

    expect(state).toEqual({ kind: 'existing', folderId: 'research-folder-id' });
  });
});
