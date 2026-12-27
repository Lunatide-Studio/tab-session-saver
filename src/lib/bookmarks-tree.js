/**
 * bookmarks-tree.js
 *
 * Pure data-transformation logic (no browser API calls, same discipline as
 * session-model.js and html-exporter.js) for turning the raw tree returned
 * by browser.bookmarks.getTree() into a flat list of folders suitable for
 * a parent-folder picker <select>.
 *
 * WHY THIS EXISTS: Chrome/Opera and Firefox do NOT structure the bookmarks
 * root the same way.
 *   - Chrome/Opera roots: "Bookmarks bar", "Other bookmarks", "Mobile bookmarks"
 *   - Firefox roots: "Bookmarks Toolbar", "Bookmarks Menu", "Other Bookmarks",
 *     "Mobile Bookmarks"
 * Rather than hardcode either shape (or branch on browser name), this module
 * walks whatever tree it's given and makes no assumption about root names,
 * count, or depth. Same feature-detect/normalize discipline as
 * capabilities.js applies to tabGroups — never assume, always derive from
 * what's actually there.
 */

/**
 * @typedef {Object} RawBookmarkNode
 * @property {string} id
 * @property {string} [parentId]
 * @property {string} [title]
 * @property {string} [url]        present on bookmarks (links); ABSENT on folders
 * @property {RawBookmarkNode[]} [children]  present on folders (even if empty)
 */

/**
 * @typedef {Object} FolderOption
 * @property {string} id
 * @property {string} title       this folder's own title, unindented
 * @property {number} depth       0 for a top-level root (e.g. "Other Bookmarks")
 * @property {string} label       display-ready: depth indentation + title,
 *                                 safe to use directly as an <option> label
 */

/** Indentation unit per depth level. Uses non-breaking spaces because plain
 * spaces get collapsed in rendered <option> text in every browser tested
 * against so far — nbsp is the standard workaround for indenting <select>
 * options. Two per level reads clearly without taking excessive width in
 * the popup's fairly narrow layout. */
const INDENT_UNIT = '\u00A0\u00A0';

/**
 * A node is a folder if it exposes a `children` array — bookmarks (links)
 * never do, folders always do (even an empty folder has `children: []`).
 * Deliberately does NOT check for the ABSENCE of `url`, since some browser
 * versions/implementations may or may not include a `url: undefined` key on
 * folder nodes — checking for the presence of `children` is the more robust
 * signal and works identically across Chrome/Opera/Firefox.
 * @param {RawBookmarkNode} node
 * @returns {boolean}
 */
export function isFolderNode(node) {
  return Array.isArray(node?.children);
}

/**
 * Flattens the raw tree from browser.bookmarks.getTree() into an ordered
 * list of folder options, depth-first, preserving the browser's own
 * top-to-bottom / left-to-right ordering.
 *
 * The absolute synthetic root (id "0" in every browser tested, with no
 * meaningful title of its own) is walked but never emitted — only its
 * descendants are. This is what makes the function browser-agnostic: it
 * doesn't special-case "skip node id 0" by ID, it just never emits a node
 * whose own title is empty/absent AND has no parent context worth showing,
 * which in practice only ever describes that synthetic root.
 *
 * @param {RawBookmarkNode[]} rawTree exactly what browser.bookmarks.getTree() resolves to
 * @returns {FolderOption[]}
 */
export function flattenBookmarkFolders(rawTree) {
  const results = [];

  function visit(node, depth) {
    if (!isFolderNode(node)) return; // bookmarks (links) are never pickable parents

    const hasTitle = typeof node.title === 'string' && node.title.trim().length > 0;

    // Only emit nodes with a real title. This naturally skips the synthetic
    // absolute root without hardcoding its id, and would equally skip any
    // other untitled container a future browser version might introduce.
    if (hasTitle) {
      results.push({
        id: node.id,
        title: node.title,
        depth,
        label: `${INDENT_UNIT.repeat(depth)}${node.title}`,
      });
    }

    const nextDepth = hasTitle ? depth + 1 : depth;
    for (const child of node.children ?? []) {
      visit(child, nextDepth);
    }
  }

  for (const root of rawTree ?? []) {
    visit(root, 0);
  }

  return results;
}

/**
 * Convenience: true if a given folder id is still present in a freshly
 * fetched folder list. Used to validate a remembered "last used folder"
 * preference against the CURRENT tree before trusting it — the folder may
 * have been deleted, renamed-and-recreated (new id), or never existed in
 * this browser profile at all (e.g. synced settings from a different
 * install). Deliberately a plain lookup, not a fuzzy title match: an id
 * that no longer exists should fall back to the default location, not
 * silently attach to a same-named-but-different folder.
 * @param {FolderOption[]} folderOptions
 * @param {string|undefined|null} folderId
 * @returns {boolean}
 */
export function folderStillExists(folderOptions, folderId) {
  if (!folderId) return false;
  return folderOptions.some((f) => f.id === folderId);
}

/**
 * Decides which folder id (if any) the "Save inside" <select> should be
 * pre-selected to when the popup opens.
 *
 * Pulled out as its own pure function — rather than left as inline logic in
 * popup.js — specifically so this decision is unit-testable with plain
 * objects, no DOM/jsdom required, matching the same "pure logic stays pure"
 * discipline as session-model.js and html-exporter.js. popup.js just calls
 * this and assigns the result; the actual "is it deleted?" decision lives
 * here where it can be tested directly.
 *
 * Rule: pre-select the remembered folder ONLY if it still exists in the
 * CURRENT tree (see folderStillExists's own doc comment for why this is a
 * strict id lookup, not a fuzzy title match). If it's gone — deleted,
 * never existed, or nothing was ever remembered — resolve to null, meaning
 * "leave it on Default location."
 *
 * @param {FolderOption[]} folderOptions the CURRENT, freshly-fetched folder list
 * @param {string|undefined|null} lastFolderId previously remembered folder id
 * @returns {string|null} the folder id to pre-select, or null for "Default location"
 */
export function resolvePreselectedFolderId(folderOptions, lastFolderId) {
  return folderStillExists(folderOptions, lastFolderId) ? lastFolderId : null;
}

/**
 * @typedef {Object} FolderTreeNode
 * @property {string} id
 * @property {string} title
 * @property {FolderTreeNode[]} children   folders only — links are never included
 */

/**
 * Builds a NESTED folder tree from the raw browser.bookmarks.getTree()
 * result — the shape an actual expandable tree UI needs, as opposed to
 * flattenBookmarkFolders' flat, depth-indexed list (which is what a plain
 * <select> needs instead). Both functions walk the same raw input and apply
 * the same two rules — skip the untitled synthetic absolute root (promoting
 * its children to top-level), and never include bookmark/link nodes — they
 * just shape the output differently for their respective UIs.
 *
 * Deliberately still browser-agnostic: does not hardcode root names/count/
 * depth, only derives structure from whatever tree is actually returned —
 * same reasoning as flattenBookmarkFolders' own doc comment.
 *
 * @param {RawBookmarkNode[]} rawTree exactly what browser.bookmarks.getTree() resolves to
 * @returns {FolderTreeNode[]}
 */
export function buildFolderTree(rawTree) {
  // visitChildren always returns a FLAT array of zero or more emittable
  // FolderTreeNodes for a given list of raw children — an untitled node
  // contributes its OWN children directly into that array (promoted up one
  // level) rather than being wrapped itself. Because this is applied
  // uniformly at every depth (not just the top), an untitled folder
  // anywhere in the tree behaves consistently with flattenBookmarkFolders'
  // own depth-tracking logic, not just at the synthetic absolute root.
  function visitChildren(rawChildren) {
    const emitted = [];
    for (const node of rawChildren ?? []) {
      if (!isFolderNode(node)) continue; // bookmarks (links) never appear in the tree

      const hasTitle = typeof node.title === 'string' && node.title.trim().length > 0;
      const childNodes = visitChildren(node.children);

      if (hasTitle) {
        emitted.push({ id: node.id, title: node.title, children: childNodes });
      } else {
        // Untitled node: don't emit itself, promote its children up to this level.
        emitted.push(...childNodes);
      }
    }
    return emitted;
  }

  return visitChildren(rawTree);
}

/**
 * Flattens a FolderTreeNode[] (as produced by buildFolderTree) back into a
 * plain array of every folder id present, depth-first. Useful for the same
 * "does this id still exist?" validation folderStillExists does for the
 * flat list — kept separate rather than merging the two representations,
 * since the tree UI and the <select> UI have genuinely different shapes to
 * validate against, and this project's rule is normalize once per use case
 * rather than force one shape to serve two different renderers.
 * @param {FolderTreeNode[]} tree
 * @returns {string[]}
 */
export function collectFolderIds(tree) {
  const ids = [];
  function visit(node) {
    ids.push(node.id);
    for (const child of node.children ?? []) {
      visit(child);
    }
  }
  for (const node of tree ?? []) {
    visit(node);
  }
  return ids;
}

/**
 * Finds the ancestor chain (root-to-immediate-parent, NOT including the
 * target node itself) for a given folder id within a nested FolderTreeNode
 * tree (as produced by buildFolderTree). Returns null if the target id
 * isn't found anywhere in the tree — distinct from returning [] for a
 * target that IS found but sits at the top level with no ancestors above it.
 *
 * Used to auto-expand exactly the path down to a pre-selected/last-used
 * folder when the tree UI first renders, so it's visible without the user
 * manually drilling in — everything else starts collapsed.
 *
 * @param {FolderTreeNode[]} tree
 * @param {string} targetId
 * @param {string[]} [ancestors] internal accumulator, callers omit this
 * @returns {string[]|null}
 */
export function findAncestorPath(tree, targetId, ancestors = []) {
  for (const node of tree ?? []) {
    if (node.id === targetId) {
      return ancestors;
    }
    const found = findAncestorPath(node.children ?? [], targetId, [...ancestors, node.id]);
    if (found !== null) return found;
  }
  return null;
}

/**
 * Builds the initial set of expanded folder ids for the tree UI: exactly
 * the ancestor path down to the given folder id (e.g. the resolved
 * last-used/preselected folder from resolvePreselectedFolderId), or an
 * empty set if that id is null/not found. Everything else starts collapsed
 * — matches the "expand the path to the pre-selected folder, collapse
 * everything else" default agreed for the tree UI.
 *
 * @param {FolderTreeNode[]} tree
 * @param {string|null} selectedFolderId
 * @returns {Set<string>}
 */
export function initialExpandedIds(tree, selectedFolderId) {
  if (!selectedFolderId) return new Set();
  const path = findAncestorPath(tree, selectedFolderId);
  return new Set(path ?? []);
}

/**
 * Toggles whether a folder's children are currently shown in the tree UI.
 * Purely a rendering concern — does not touch selection or pending-new-
 * folder state (see folder-picker-model.js for those).
 * @param {Set<string>} expandedIds
 * @param {string} folderId
 * @returns {Set<string>} a NEW Set — never mutates the one passed in
 */
export function toggleExpanded(expandedIds, folderId) {
  const next = new Set(expandedIds);
  if (next.has(folderId)) {
    next.delete(folderId);
  } else {
    next.add(folderId);
  }
  return next;
}
