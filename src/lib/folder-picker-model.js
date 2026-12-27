/**
 * folder-picker-model.js
 *
 * Pure state/decision logic for the expandable-tree "Save inside" picker.
 * No DOM, no browser API calls — same discipline as session-model.js,
 * html-exporter.js, and bookmarks-tree.js. The eventual tree UI in
 * popup.js should be a thin rendering layer that calls into this module
 * for every decision; this is what keeps those decisions unit-testable
 * without jsdom (see the popup.js test-coverage gap discussed and
 * deliberately left as a manual-smoke-test item elsewhere in this project).
 *
 * Covers two things:
 *   1. Selection: which existing folder id (if any) is the user currently
 *      pointed at in the tree.
 *   2. Pending new folder: a folder the user has asked to create, held as
 *      UI-only state (name + parent) until the whole session is actually
 *      saved — see PICKER STATE SHAPE below for why nothing touches real
 *      bookmarks until save time.
 *
 * PICKER STATE SHAPE
 * A PickerState is one of:
 *   { kind: 'existing', folderId: string | null }
 *     folderId === null means "top level" (no parent folder at all — the
 *     browser's default bookmarks location, matching today's "Default
 *     location" behavior).
 *   { kind: 'pending-new', name: string, parentFolderId: string | null }
 *     A NOT-YET-CREATED folder the user named via "+ New Folder", anchored
 *     under whichever existing folder was selected at the time (or top
 *     level if none was). Nothing in bookmarks has been touched yet.
 *
 * This mirrors the create-on-save decision already settled for this
 * feature: creating the folder immediately on click would leave an orphan
 * empty folder behind if the user closes the popup without saving —
 * exactly the kind of stray side effect this codebase avoids everywhere
 * else (nothing persists until a save actually succeeds).
 */

/**
 * Initial state when the tree first loads: pre-select the resolved
 * last-used folder (see bookmarks-tree.js's resolvePreselectedFolderId),
 * or top level if there's no valid remembered folder — same "last saved
 * area first, top level otherwise" rule already agreed for the flat
 * picker, just expressed as a PickerState here instead of a raw id.
 *
 * @param {string|null} preselectedFolderId result of resolvePreselectedFolderId()
 * @returns {{kind: 'existing', folderId: string|null}}
 */
export function initialPickerState(preselectedFolderId) {
  return { kind: 'existing', folderId: preselectedFolderId ?? null };
}

/**
 * User clicked/navigated to an existing folder node in the tree (or clicked
 * "Top Level" to represent no parent at all).
 * @param {string|null} folderId
 * @returns {{kind: 'existing', folderId: string|null}}
 */
export function selectExistingFolder(folderId) {
  return { kind: 'existing', folderId: folderId ?? null };
}

/**
 * User is currently pointed at "existing" state and clicks "+ New Folder",
 * typing a name. The new folder is anchored under whatever was selected at
 * the time this is called — if the user was on an "existing" folder, that
 * folder becomes the parent; if a pending-new-folder was somehow already
 * active (defensive — the UI shouldn't allow stacking these in v1), this
 * treats its OWN parentFolderId as the anchor, so nesting intent survives
 * even if the UI ever allows chaining "+ New Folder" clicks.
 *
 * @param {{kind: 'existing', folderId: string|null} | {kind: 'pending-new', name: string, parentFolderId: string|null}} currentState
 * @param {string} name
 * @returns {{kind: 'pending-new', name: string, parentFolderId: string|null}}
 */
export function beginNewFolder(currentState, name) {
  const parentFolderId = currentState?.kind === 'pending-new'
    ? currentState.parentFolderId
    : currentState?.folderId ?? null;

  return { kind: 'pending-new', name, parentFolderId };
}

/**
 * User edited the name of a pending (not-yet-created) new folder.
 * No-ops (returns the state unchanged) if called against an "existing"
 * state — renaming only makes sense for a pending-new node, and silently
 * ignoring a misapplied call here is safer than throwing and interrupting
 * the save flow over a UI-sequencing bug.
 * @param {{kind: string, [key: string]: any}} currentState
 * @param {string} name
 */
export function renamePendingFolder(currentState, name) {
  if (currentState?.kind !== 'pending-new') return currentState;
  return { ...currentState, name };
}

/**
 * User cancelled the pending new-folder, reverting to whatever existing
 * folder it was anchored under (or top level).
 * @param {{kind: string, [key: string]: any}} currentState
 * @returns {{kind: 'existing', folderId: string|null}}
 */
export function cancelPendingFolder(currentState) {
  if (currentState?.kind !== 'pending-new') return currentState;
  return { kind: 'existing', folderId: currentState.parentFolderId };
}

/**
 * True if the given state represents a real, already-existing folder
 * selection (including "top level", i.e. folderId === null) rather than an
 * uncommitted pending-new folder. Named as a predicate specifically so
 * popup.js can branch on it without knowing the state's internal shape.
 * @param {{kind: string}} state
 * @returns {boolean}
 */
export function isExistingSelection(state) {
  return state?.kind === 'existing';
}

/**
 * True if the given state represents an uncommitted "+ New Folder" in
 * progress, not yet created in real bookmarks.
 * @param {{kind: string}} state
 * @returns {boolean}
 */
export function isPendingNewFolder(state) {
  return state?.kind === 'pending-new';
}

/**
 * Translates the current PickerState into exactly what saveSessionToBookmarks
 * (src/lib/bookmarks-saver.js) needs at save time.
 *
 * - 'existing' -> { parentFolderId: <id or undefined> }. undefined (not
 *   null) specifically because bookmarks-saver.js's createFolder() checks
 *   `parentId ? {...} : {...}` — passing null would be truthy-checked as
 *   present in a naive check, so this translation deliberately produces
 *   undefined for "no parent" to match what that function already expects.
 * - 'pending-new' -> { newFolderName, parentFolderId } so the caller (a
 *   future bookmarks-saver.js extension) can create that folder FIRST,
 *   then use its real new id as the session's parent — see this module's
 *   own top-of-file note on why creation is deferred to save time.
 *
 * Deliberately returns a validation error string instead of throwing when
 * a pending-new folder has a blank name — "+ New Folder" produced an empty
 * name is a UI-input mistake, not an exceptional program state, and the
 * caller (popup.js) should surface it as a normal inline validation
 * message rather than an unexpected crash.
 *
 * @param {{kind: 'existing', folderId: string|null} | {kind: 'pending-new', name: string, parentFolderId: string|null}} state
 * @returns {{ok: true, parentFolderId?: string, newFolderName?: string} | {ok: false, error: string}}
 */
export function resolveSaveTarget(state) {
  if (isExistingSelection(state)) {
    return { ok: true, parentFolderId: state.folderId ?? undefined };
  }

  if (isPendingNewFolder(state)) {
    const trimmedName = typeof state.name === 'string' ? state.name.trim() : '';
    if (trimmedName.length === 0) {
      return { ok: false, error: 'New folder name cannot be empty.' };
    }
    return {
      ok: true,
      newFolderName: trimmedName,
      parentFolderId: state.parentFolderId ?? undefined,
    };
  }

  return { ok: false, error: `resolveSaveTarget: unrecognized picker state kind "${state?.kind}"` };
}
