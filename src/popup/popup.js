// popup.js
// Owns all user interaction. Talks to the background service worker for
// every browser-API side effect (capturing tabs/groups, writing bookmarks,
// listing bookmark folders); only drives the HTML-export *download* itself,
// since MV3 service workers don't reliably retain Blob/URL.createObjectURL
// access the way a normal page does. See src/lib/html-exporter.js for the
// actual string building (kept browser-API-free and unit-testable).
//
// Also owns reading/writing the user's preferences (session-name prefix,
// last-used bookmarks parent folder) via browser.storage.local (see
// src/lib/preferences.js) — these are the popup's own preferences to keep,
// not something the background worker needs to know about, so they're
// handled directly here rather than via message-passing.
//
// FOLDER PICKER: this is deliberately a thin RENDERING layer only. Every
// actual decision (which node to pre-select, what expands by default,
// what happens on "+ New Folder", how to translate the current picker
// state into what bookmarks-saver.js needs at save time) lives in pure,
// unit-tested functions in src/lib/bookmarks-tree.js and
// src/lib/folder-picker-model.js. popup.js just calls them and reflects
// the result in the DOM — see NEXT_STEPS.md / SMOKE_TEST.md for why the
// DOM wiring itself stays a manual-smoke-test item rather than automated.

import browser from 'webextension-polyfill';
import { defaultSessionName, extractSessionNamePrefix } from '../lib/session-model.js';
import { exportSessionToHtml, toSafeFilename } from '../lib/html-exporter.js';
import {
  resolvePreselectedFolderId,
  initialExpandedIds,
  toggleExpanded,
} from '../lib/bookmarks-tree.js';
import {
  initialPickerState,
  selectExistingFolder,
  beginNewFolder,
  renamePendingFolder,
  cancelPendingFolder,
  isPendingNewFolder,
  resolveSaveTarget,
} from '../lib/folder-picker-model.js';
import {
  loadSessionNamePrefix,
  saveSessionNamePrefix,
  loadLastParentFolderId,
  saveLastParentFolderId,
} from '../lib/preferences.js';

const els = {
  summaryText: document.getElementById('summary-text'),
  sessionName: document.getElementById('session-name'),
  destinationRadios: () => Array.from(document.querySelectorAll('input[name="destination"]')),
  parentFolderField: document.getElementById('parent-folder-field'),
  folderTree: document.getElementById('folder-tree'),
  folderTreeToplevel: document.querySelector('.folder-tree-toplevel'),
  folderTreeBranches: document.getElementById('folder-tree-branches'),
  newFolderButton: document.getElementById('new-folder-button'),
  newFolderRow: document.getElementById('new-folder-row'),
  newFolderNameInput: document.getElementById('new-folder-name'),
  newFolderCancel: document.getElementById('new-folder-cancel'),
  saveButton: document.getElementById('save-button'),
  status: document.getElementById('status'),
};

/** @type {{ session: import('../lib/session-model.js').Session, groupsSupported: boolean } | null} */
let captured = null;

/** The prefix loaded from storage at popup-open time (or the default, if
 * nothing was saved yet). Kept around so saveToBookmarks/saveAsHtml only
 * persist a NEW value back to storage when it actually changed. */
let loadedPrefix = null;

/** @type {import('../lib/bookmarks-tree.js').FolderOption[]} */
let folderOptions = [];

/** @type {import('../lib/bookmarks-tree.js').FolderTreeNode[]} */
let folderTree = [];

/** Current folder-picker state — see src/lib/folder-picker-model.js for the
 * full shape. Starts as 'existing' pointed at nothing until init() resolves
 * the actual preselected folder. */
let pickerState = initialPickerState(null);

/** Which folder ids are currently expanded in the tree UI. A plain Set,
 * replaced (never mutated) on every change — see toggleExpanded's own doc
 * comment for why. */
let expandedIds = new Set();

init();

async function init() {
  setSaveEnabled(false);
  setStatus('');
  updateParentFolderVisibility();

  // Kick off everything independent in parallel — none of these depend on
  // each other, and there's no reason to make the user wait for one before
  // starting the next.
  const [captureResponse, prefix, lastFolderId, foldersResponse] = await Promise.all([
    browser.runtime.sendMessage({ type: 'CAPTURE_SESSION' }),
    loadSessionNamePrefix(browser.storage.local),
    loadLastParentFolderId(browser.storage.local),
    browser.runtime.sendMessage({ type: 'LIST_BOOKMARK_FOLDERS' }),
  ]);

  loadedPrefix = prefix;
  initFolderTree(foldersResponse, lastFolderId);

  if (!captureResponse?.ok) {
    setStatus(`Couldn't read the current window's tabs: ${captureResponse?.error ?? 'unknown error'}`, 'error');
    els.summaryText.textContent = 'Unable to load tabs.';
    return;
  }

  captured = { session: captureResponse.session, groupsSupported: captureResponse.groupsSupported };

  // Note: intentionally no UI indication when groupsSupported is false. On
  // browsers without the tabGroups API (e.g. older Firefox), the session is
  // still captured and saved correctly — every tab is simply "ungrouped" as
  // far as this run is concerned, so the summary line below already reads
  // naturally without a group count. Surfacing a "your browser doesn't
  // support this" banner would only tell users about a feature they never
  // had access to in the first place, with no way to act on it.
  els.summaryText.textContent = describeCounts(captured.session);
  els.sessionName.value = defaultSessionName(captured.session, { prefix: loadedPrefix });

  setSaveEnabled(true);
}

/**
 * Sets up the folder-tree picker from a LIST_BOOKMARK_FOLDERS response: the
 * decision layer (resolvePreselectedFolderId, initialExpandedIds,
 * initialPickerState — all pure, unit-tested) resolves what should be
 * selected/expanded; this function just applies that to the DOM.
 *
 * On any failure (message error, bookmarks API unavailable), leaves the
 * tree at just its always-present "Top Level" node with no fetched
 * branches — the picker still fully works, it just offers only the one
 * option, same degrade-gracefully behavior the flat <select> had before.
 *
 * @param {{ok?: boolean, folders?: import('../lib/bookmarks-tree.js').FolderOption[], tree?: import('../lib/bookmarks-tree.js').FolderTreeNode[], error?: string}} foldersResponse
 * @param {string|null} lastFolderId previously remembered folder id, to pre-select if still valid
 */
function initFolderTree(foldersResponse, lastFolderId) {
  if (!foldersResponse?.ok || !Array.isArray(foldersResponse.folders) || !Array.isArray(foldersResponse.tree)) {
    console.warn('[popup] could not load bookmark folders, folder tree will only offer Top Level:', foldersResponse?.error);
    pickerState = initialPickerState(null);
    renderFolderTree();
    return;
  }

  folderOptions = foldersResponse.folders;
  folderTree = foldersResponse.tree;

  const preselectedId = resolvePreselectedFolderId(folderOptions, lastFolderId);
  pickerState = initialPickerState(preselectedId);
  expandedIds = initialExpandedIds(folderTree, preselectedId);

  renderFolderTree();
}

/**
 * Renders the entire folder tree from scratch: the "Top Level" node's
 * selected state, plus the fetched branches recursively. Re-run after
 * every state change (selection, expand/collapse, entering/leaving
 * pending-new-folder mode) rather than trying to patch the DOM
 * incrementally — the tree is small (a user's bookmark folder count is
 * nowhere near large enough for full-rerender cost to matter), and a full
 * re-render means there's exactly one code path to keep correct.
 */
function renderFolderTree() {
  const selectedId = isPendingNewFolder(pickerState) ? pickerState.parentFolderId : pickerState.folderId;

  els.folderTreeToplevel.setAttribute('aria-selected', String(selectedId === null));

  els.folderTreeBranches.innerHTML = '';
  for (const node of folderTree) {
    els.folderTreeBranches.appendChild(renderTreeNode(node, 0, selectedId));
  }

  renderPendingNewFolderRow();
}

/**
 * Recursively builds the DOM for one folder node and its children (if
 * currently expanded). Selection/expansion state is read from the module-
 * level pickerState/expandedIds — this function only ever produces
 * elements and wires their event listeners to call back into the pure
 * state-transition functions, never decides anything itself.
 *
 * @param {import('../lib/bookmarks-tree.js').FolderTreeNode} node
 * @param {number} depth
 * @param {string|null} selectedId the id currently considered "selected" for rendering purposes
 * @returns {HTMLElement} a wrapper containing this node's row + its (possibly hidden) children
 */
function renderTreeNode(node, depth, selectedId) {
  const wrapper = document.createElement('div');

  const hasChildren = node.children.length > 0;
  const isExpanded = expandedIds.has(node.id);

  const row = document.createElement('div');
  row.className = 'folder-tree-node';
  row.style.setProperty('--depth', String(depth));
  row.dataset.folderId = node.id;
  row.setAttribute('role', 'treeitem');
  row.setAttribute('tabindex', '0');
  row.setAttribute('aria-selected', String(node.id === selectedId));
  if (hasChildren) row.setAttribute('aria-expanded', String(isExpanded));

  if (hasChildren) {
    const toggle = document.createElement('span');
    toggle.className = `folder-tree-toggle${isExpanded ? ' expanded' : ''}`;
    toggle.textContent = '▶';
    toggle.addEventListener('click', (e) => {
      e.stopPropagation(); // don't also trigger the row's own select handler
      expandedIds = toggleExpanded(expandedIds, node.id);
      renderFolderTree();
    });
    row.appendChild(toggle);
  } else {
    const spacer = document.createElement('span');
    spacer.className = 'folder-tree-toggle-spacer';
    row.appendChild(spacer);
  }

  const label = document.createElement('span');
  label.className = 'folder-tree-label';
  label.textContent = node.title;
  row.appendChild(label);

  const selectThisNode = () => {
    pickerState = selectExistingFolder(node.id);
    renderFolderTree();
  };
  row.addEventListener('click', selectThisNode);
  row.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      selectThisNode();
    }
  });

  wrapper.appendChild(row);

  if (hasChildren) {
    const branchesContainer = document.createElement('div');
    branchesContainer.className = 'folder-tree-branches';
    branchesContainer.hidden = !isExpanded;
    for (const child of node.children) {
      branchesContainer.appendChild(renderTreeNode(child, depth + 1, selectedId));
    }
    wrapper.appendChild(branchesContainer);
  }

  return wrapper;
}

// "Top Level" node's own click/keyboard handling — it's always present in
// the HTML (not re-rendered by renderFolderTree), so it's wired once here
// rather than inside renderTreeNode.
const selectTopLevel = () => {
  pickerState = selectExistingFolder(null);
  renderFolderTree();
};
els.folderTreeToplevel.addEventListener('click', selectTopLevel);
els.folderTreeToplevel.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    selectTopLevel();
  }
});

/**
 * Shows/hides the "+ New Folder" input row and button based on whether
 * pickerState is currently 'pending-new'. Does NOT decide when to enter or
 * leave that state — see the newFolderButton/newFolderCancel listeners
 * below, and folder-picker-model.js's beginNewFolder/cancelPendingFolder.
 */
function renderPendingNewFolderRow() {
  const pending = isPendingNewFolder(pickerState);

  els.newFolderRow.hidden = !pending;
  els.newFolderButton.hidden = pending;

  if (pending && els.newFolderNameInput.value !== pickerState.name) {
    els.newFolderNameInput.value = pickerState.name;
  }
  if (pending) {
    els.newFolderNameInput.focus();
  }
}

els.newFolderButton.addEventListener('click', () => {
  pickerState = beginNewFolder(pickerState, '');
  renderFolderTree();
});

els.newFolderNameInput.addEventListener('input', (e) => {
  pickerState = renamePendingFolder(pickerState, e.target.value);
  // Deliberately NOT calling renderFolderTree() here — re-rendering the
  // whole tree (and therefore recreating this very input) on every
  // keystroke would steal focus/cursor position out from under the user.
  // The tree's own selection/expansion visuals don't depend on the pending
  // name, only on WHICH state kind is active, which hasn't changed here.
});

els.newFolderCancel.addEventListener('click', () => {
  pickerState = cancelPendingFolder(pickerState);
  renderFolderTree();
});

function describeCounts(session) {
  const totalTabs = session.allTabs.length;
  const groupCount = session.groups.length;
  const pinnedTabs = session.allTabs.filter((t) => t.pinned).length;

  const parts = [`${totalTabs} tab${totalTabs === 1 ? '' : 's'}`];
  if (groupCount > 0) {
    parts.push(`${groupCount} group${groupCount === 1 ? '' : 's'}`);
  }
  if (pinnedTabs > 0) {
    parts.push(`${pinnedTabs} pinned`);
  }
  return parts.join(' · ');
}

function setSaveEnabled(enabled) {
  els.saveButton.disabled = !enabled;
}

function setStatus(text, kind) {
  els.status.textContent = text;
  els.status.hidden = !text;
  els.status.classList.remove('error', 'success');
  if (kind) els.status.classList.add(kind);
}

function currentRootTitle() {
  const typed = els.sessionName.value.trim();
  return typed || defaultSessionName(captured.session, { prefix: loadedPrefix });
}

/**
 * The parent-folder picker only makes sense for the "Bookmarks folder"
 * destination — hide it entirely for "HTML file" rather than leaving it
 * visible-but-meaningless, since an HTML export has no bookmarks parent.
 */
function updateParentFolderVisibility() {
  const isBookmarks = selectedDestination() === 'bookmarks';
  els.parentFolderField.hidden = !isBookmarks;
}

els.destinationRadios().forEach((radio) => {
  radio.addEventListener('change', updateParentFolderVisibility);
});

/**
 * Persist whatever prefix the user is effectively using right now, but only
 * if it actually differs from what was loaded — avoids a pointless
 * storage.set() call on every single save when the user never touched the
 * field (the common case).
 */
async function persistPrefixIfChanged() {
  const prefix = extractSessionNamePrefix(els.sessionName.value);
  if (!prefix || prefix === loadedPrefix) return;

  await saveSessionNamePrefix(browser.storage.local, prefix);
  loadedPrefix = prefix;
}

/**
 * Persist whichever folder the session ACTUALLY ended up saved into as the
 * new "last used" folder. For an 'existing' selection that's simply its id
 * (skipped entirely for Top Level, i.e. folderId === null — nothing worth
 * remembering there). For a freshly created folder, saveResult.newFolderId
 * is the real id bookmarks-saver.js assigned it — the ORIGINAL pending
 * state has no real id at all, so this can only be resolved after a
 * successful save, not from pickerState alone.
 * @param {{ newFolderId?: string }} saveResult
 */
async function persistLastFolderFromSaveResult(saveResult) {
  const folderId = saveResult?.newFolderId ?? (isPendingNewFolder(pickerState) ? null : pickerState.folderId);
  if (!folderId) return;

  await saveLastParentFolderId(browser.storage.local, folderId);
}

function selectedDestination() {
  const checked = els.destinationRadios().find((r) => r.checked);
  return checked?.value ?? 'bookmarks';
}

els.saveButton.addEventListener('click', async () => {
  if (!captured) return;

  const destination = selectedDestination();
  if (destination === 'html') {
    await saveAsHtml();
  } else {
    await saveToBookmarks();
  }
});

async function saveToBookmarks() {
  // resolveSaveTarget is the ONE place that knows how to translate the
  // current picker state into what the message payload needs — including
  // rejecting a blank pending-new-folder name. popup.js just surfaces
  // whatever it decides.
  const target = resolveSaveTarget(pickerState);
  if (!target.ok) {
    setStatus(target.error, 'error');
    return;
  }

  setSaveEnabled(false);
  setStatus('Saving to bookmarks…');

  const response = await browser.runtime.sendMessage({
    type: 'SAVE_TO_BOOKMARKS',
    payload: {
      session: captured.session,
      rootTitle: currentRootTitle(),
      parentFolderId: target.parentFolderId,
      newFolderName: target.newFolderName,
    },
  });

  if (response?.ok) {
    setStatus('Saved to bookmarks.', 'success');
    // Only remember preferences once we know the save actually succeeded —
    // no point persisting a preference tied to a save that failed.
    await Promise.all([
      persistPrefixIfChanged(),
      persistLastFolderFromSaveResult(response),
    ]);
  } else {
    setStatus(`Couldn't save to bookmarks: ${response?.error ?? 'unknown error'}`, 'error');
  }
  setSaveEnabled(true);
}

async function saveAsHtml() {
  setSaveEnabled(false);
  setStatus('Building HTML file…');

  try {
    const rootTitle = currentRootTitle();
    const html = exportSessionToHtml(captured.session, { sessionName: rootTitle });
    const filename = toSafeFilename(rootTitle);

    // Service workers can't reliably create object URLs; the popup can.
    // A data: URL keeps this working even if the popup closes the instant
    // downloads.download() is called (Chrome/Opera/Firefox all accept it).
    const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;

    await browser.downloads.download({
      url: dataUrl,
      filename,
      saveAs: true,
    });

    setStatus('HTML file download started.', 'success');
    // No persistLastFolderFromSaveResult() here on purpose — an HTML export
    // has no bookmarks parent folder involved at all.
    await persistPrefixIfChanged();
  } catch (err) {
    console.error('HTML export failed:', err);
    setStatus(`Couldn't build the HTML file: ${err?.message ?? err}`, 'error');
  }

  setSaveEnabled(true);
}
