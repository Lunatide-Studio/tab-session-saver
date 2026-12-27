import { describe, it, expect } from 'vitest';
import { isFolderNode, flattenBookmarkFolders, folderStillExists, resolvePreselectedFolderId, buildFolderTree, collectFolderIds, findAncestorPath, initialExpandedIds, toggleExpanded } from '../src/lib/bookmarks-tree.js';

describe('isFolderNode', () => {
  it('treats a node with a children array as a folder, even if empty', () => {
    expect(isFolderNode({ id: '1', title: 'Empty Folder', children: [] })).toBe(true);
  });

  it('treats a node with a url as NOT a folder', () => {
    expect(isFolderNode({ id: '2', title: 'A Link', url: 'https://example.com' })).toBe(false);
  });

  it('returns false for null/undefined', () => {
    expect(isFolderNode(null)).toBe(false);
    expect(isFolderNode(undefined)).toBe(false);
  });
});

describe('flattenBookmarkFolders', () => {
  it('flattens a Chrome/Opera-shaped tree (Bookmarks bar / Other bookmarks / Mobile bookmarks)', () => {
    const rawTree = [
      {
        id: '0',
        title: '',
        children: [
          {
            id: '1',
            title: 'Bookmarks bar',
            children: [
              { id: '10', title: 'Work', children: [{ id: '100', title: 'Old link', url: 'https://a.com' }] },
            ],
          },
          { id: '2', title: 'Other bookmarks', children: [] },
          { id: '3', title: 'Mobile bookmarks', children: [] },
        ],
      },
    ];

    const folders = flattenBookmarkFolders(rawTree);

    // Synthetic absolute root (id "0", empty title) should never be emitted.
    expect(folders.find((f) => f.id === '0')).toBeUndefined();

    expect(folders.map((f) => f.id)).toEqual(['1', '10', '2', '3']);
    expect(folders.find((f) => f.id === '1')).toMatchObject({ title: 'Bookmarks bar', depth: 0 });
    expect(folders.find((f) => f.id === '10')).toMatchObject({ title: 'Work', depth: 1 });
    expect(folders.find((f) => f.id === '2')).toMatchObject({ title: 'Other bookmarks', depth: 0 });
  });

  it('flattens a Firefox-shaped tree (Bookmarks Toolbar / Bookmarks Menu / Other Bookmarks / Mobile Bookmarks) just as well', () => {
    const rawTree = [
      {
        id: 'root________',
        title: '',
        children: [
          { id: 'toolbar_____', title: 'Bookmarks Toolbar', children: [] },
          {
            id: 'menu________',
            title: 'Bookmarks Menu',
            children: [
              { id: 'menu-sub', title: 'Reading List', children: [] },
            ],
          },
          { id: 'unfiled_____', title: 'Other Bookmarks', children: [] },
          { id: 'mobile______', title: 'Mobile Bookmarks', children: [] },
        ],
      },
    ];

    const folders = flattenBookmarkFolders(rawTree);

    expect(folders.map((f) => f.title)).toEqual([
      'Bookmarks Toolbar',
      'Bookmarks Menu',
      'Reading List',
      'Other Bookmarks',
      'Mobile Bookmarks',
    ]);
    expect(folders.find((f) => f.id === 'menu-sub')).toMatchObject({ depth: 1 });
  });

  it('never emits bookmark (link) nodes, only folders', () => {
    const rawTree = [
      {
        id: '0',
        title: '',
        children: [
          {
            id: '1',
            title: 'Bookmarks bar',
            children: [
              { id: '10', title: 'A Link', url: 'https://a.com' },
              { id: '11', title: 'A Sub Folder', children: [] },
            ],
          },
        ],
      },
    ];

    const folders = flattenBookmarkFolders(rawTree);
    expect(folders.map((f) => f.id)).toEqual(['1', '11']);
  });

  it('produces an indented label proportional to depth', () => {
    const rawTree = [
      {
        id: '0',
        title: '',
        children: [
          {
            id: '1',
            title: 'Bookmarks bar',
            children: [
              { id: '10', title: 'Work', children: [{ id: '100', title: 'Deep', children: [] }] },
            ],
          },
        ],
      },
    ];

    const folders = flattenBookmarkFolders(rawTree);
    const root = folders.find((f) => f.id === '1');
    const child = folders.find((f) => f.id === '10');
    const grandchild = folders.find((f) => f.id === '100');

    expect(root.label).toBe('Bookmarks bar');
    expect(child.label.endsWith('Work')).toBe(true);
    expect(grandchild.label.length).toBeGreaterThan(child.label.length);
  });

  it('handles an empty tree without throwing', () => {
    expect(flattenBookmarkFolders([])).toEqual([]);
    expect(flattenBookmarkFolders(undefined)).toEqual([]);
  });

  it('preserves the tree\'s own top-to-bottom ordering (depth-first)', () => {
    const rawTree = [
      {
        id: '0',
        title: '',
        children: [
          { id: 'a', title: 'Alpha', children: [] },
          { id: 'b', title: 'Beta', children: [{ id: 'b1', title: 'Beta Child', children: [] }] },
          { id: 'c', title: 'Gamma', children: [] },
        ],
      },
    ];

    const folders = flattenBookmarkFolders(rawTree);
    expect(folders.map((f) => f.id)).toEqual(['a', 'b', 'b1', 'c']);
  });
});

describe('folderStillExists', () => {
  const folders = [
    { id: '1', title: 'Bookmarks bar', depth: 0, label: 'Bookmarks bar' },
    { id: '10', title: 'Work', depth: 1, label: '  Work' },
  ];

  it('returns true when the id is present', () => {
    expect(folderStillExists(folders, '10')).toBe(true);
  });

  it('returns false when the id is absent (e.g. folder was deleted)', () => {
    expect(folderStillExists(folders, '999')).toBe(false);
  });

  it('returns false for null/undefined/empty id without throwing', () => {
    expect(folderStillExists(folders, null)).toBe(false);
    expect(folderStillExists(folders, undefined)).toBe(false);
    expect(folderStillExists(folders, '')).toBe(false);
  });

  it('returns false against an empty folder list', () => {
    expect(folderStillExists([], '1')).toBe(false);
  });
});

describe('resolvePreselectedFolderId', () => {
  const folders = [
    { id: '1', title: 'Bookmarks bar', depth: 0, label: 'Bookmarks bar' },
    { id: '10', title: 'Work', depth: 1, label: '  Work' },
  ];

  it('pre-selects the remembered folder when it still exists in the current tree', () => {
    expect(resolvePreselectedFolderId(folders, '10')).toBe('10');
  });

  it('falls back to null ("Default location") when the remembered folder was deleted', () => {
    // '999' was remembered from a previous session but is no longer present
    // in the freshly-fetched folder list — simulating the folder having
    // been deleted (or renamed-and-recreated with a new id) since then.
    expect(resolvePreselectedFolderId(folders, '999')).toBeNull();
  });

  it('falls back to null when nothing was ever remembered', () => {
    expect(resolvePreselectedFolderId(folders, null)).toBeNull();
    expect(resolvePreselectedFolderId(folders, undefined)).toBeNull();
  });

  it('falls back to null against an empty folder list, even with a non-empty remembered id', () => {
    // e.g. bookmarks API failed to load / returned nothing this run.
    expect(resolvePreselectedFolderId([], '10')).toBeNull();
  });
});

describe('buildFolderTree', () => {
  it('builds a nested tree from a Chrome/Opera-shaped raw tree, promoting the untitled root\'s children to top level', () => {
    const rawTree = [
      {
        id: '0',
        title: '',
        children: [
          {
            id: '1',
            title: 'Bookmarks bar',
            children: [
              { id: '10', title: 'Work', children: [{ id: '100', title: 'Old link', url: 'https://a.com' }] },
            ],
          },
          { id: '2', title: 'Other bookmarks', children: [] },
        ],
      },
    ];

    const tree = buildFolderTree(rawTree);

    expect(tree).toEqual([
      {
        id: '1',
        title: 'Bookmarks bar',
        children: [
          { id: '10', title: 'Work', children: [] },
        ],
      },
      { id: '2', title: 'Other bookmarks', children: [] },
    ]);
  });

  it('builds a nested tree from a Firefox-shaped raw tree just as well', () => {
    const rawTree = [
      {
        id: 'root________',
        title: '',
        children: [
          { id: 'toolbar_____', title: 'Bookmarks Toolbar', children: [] },
          {
            id: 'menu________',
            title: 'Bookmarks Menu',
            children: [{ id: 'menu-sub', title: 'Reading List', children: [] }],
          },
        ],
      },
    ];

    const tree = buildFolderTree(rawTree);

    expect(tree).toEqual([
      { id: 'toolbar_____', title: 'Bookmarks Toolbar', children: [] },
      {
        id: 'menu________',
        title: 'Bookmarks Menu',
        children: [{ id: 'menu-sub', title: 'Reading List', children: [] }],
      },
    ]);
  });

  it('never includes bookmark (link) nodes, only folders', () => {
    const rawTree = [
      {
        id: '0',
        title: '',
        children: [
          {
            id: '1',
            title: 'Bookmarks bar',
            children: [
              { id: '10', title: 'A Link', url: 'https://a.com' },
              { id: '11', title: 'A Sub Folder', children: [] },
            ],
          },
        ],
      },
    ];

    const tree = buildFolderTree(rawTree);
    expect(tree).toEqual([
      { id: '1', title: 'Bookmarks bar', children: [{ id: '11', title: 'A Sub Folder', children: [] }] },
    ]);
  });

  it('promotes an untitled folder\'s children even when it appears NESTED, not just at the synthetic root', () => {
    // Simulates some hypothetical browser/version emitting an untitled
    // container below the top level, not just at the absolute root.
    const rawTree = [
      {
        id: '0',
        title: '',
        children: [
          {
            id: '1',
            title: 'Bookmarks bar',
            children: [
              {
                id: 'untitled-nested',
                title: '',
                children: [{ id: '10', title: 'Promoted Child', children: [] }],
              },
            ],
          },
        ],
      },
    ];

    const tree = buildFolderTree(rawTree);
    expect(tree).toEqual([
      { id: '1', title: 'Bookmarks bar', children: [{ id: '10', title: 'Promoted Child', children: [] }] },
    ]);
  });

  it('handles an empty tree without throwing', () => {
    expect(buildFolderTree([])).toEqual([]);
    expect(buildFolderTree(undefined)).toEqual([]);
  });

  it('preserves sibling ordering', () => {
    const rawTree = [
      {
        id: '0',
        title: '',
        children: [
          { id: 'a', title: 'Alpha', children: [] },
          { id: 'b', title: 'Beta', children: [] },
          { id: 'c', title: 'Gamma', children: [] },
        ],
      },
    ];

    const tree = buildFolderTree(rawTree);
    expect(tree.map((n) => n.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('collectFolderIds', () => {
  it('collects every id in a nested tree, depth-first', () => {
    const tree = [
      { id: '1', title: 'Bookmarks bar', children: [{ id: '10', title: 'Work', children: [{ id: '100', title: 'Deep', children: [] }] }] },
      { id: '2', title: 'Other bookmarks', children: [] },
    ];

    expect(collectFolderIds(tree)).toEqual(['1', '10', '100', '2']);
  });

  it('returns an empty array for an empty tree', () => {
    expect(collectFolderIds([])).toEqual([]);
    expect(collectFolderIds(undefined)).toEqual([]);
  });
});

const SAMPLE_FOLDER_TREE = [
  {
    id: '1',
    title: 'Bookmarks bar',
    children: [
      { id: '10', title: 'Work', children: [{ id: '100', title: 'Deep', children: [] }] },
      { id: '11', title: 'Personal', children: [] },
    ],
  },
  { id: '2', title: 'Other bookmarks', children: [] },
];

describe('findAncestorPath', () => {
  it('returns [] for a top-level node (no ancestors above it)', () => {
    expect(findAncestorPath(SAMPLE_FOLDER_TREE, '1')).toEqual([]);
  });

  it('returns the ancestor chain, root-to-immediate-parent, for a nested node', () => {
    expect(findAncestorPath(SAMPLE_FOLDER_TREE, '10')).toEqual(['1']);
    expect(findAncestorPath(SAMPLE_FOLDER_TREE, '100')).toEqual(['1', '10']);
  });

  it('returns null when the target id is not found anywhere', () => {
    expect(findAncestorPath(SAMPLE_FOLDER_TREE, '999')).toBeNull();
  });

  it('distinguishes "found at top level" ([]) from "not found at all" (null)', () => {
    expect(findAncestorPath(SAMPLE_FOLDER_TREE, '2')).toEqual([]);
    expect(findAncestorPath(SAMPLE_FOLDER_TREE, '2')).not.toBeNull();
    expect(findAncestorPath(SAMPLE_FOLDER_TREE, 'nope')).toBeNull();
  });
});

describe('initialExpandedIds', () => {
  it('expands exactly the ancestor path down to the selected folder', () => {
    expect(initialExpandedIds(SAMPLE_FOLDER_TREE, '100')).toEqual(new Set(['1', '10']));
  });

  it('expands nothing when the selected folder is top-level (no ancestors)', () => {
    expect(initialExpandedIds(SAMPLE_FOLDER_TREE, '1')).toEqual(new Set());
  });

  it('expands nothing when selectedFolderId is null', () => {
    expect(initialExpandedIds(SAMPLE_FOLDER_TREE, null)).toEqual(new Set());
  });

  it('expands nothing when the selected folder id is not found in the tree', () => {
    expect(initialExpandedIds(SAMPLE_FOLDER_TREE, '999')).toEqual(new Set());
  });
});

describe('toggleExpanded', () => {
  it('expands a collapsed folder', () => {
    const next = toggleExpanded(new Set(), '1');
    expect(next.has('1')).toBe(true);
  });

  it('collapses an expanded folder', () => {
    const next = toggleExpanded(new Set(['1']), '1');
    expect(next.has('1')).toBe(false);
  });

  it('does not mutate the Set passed in', () => {
    const original = new Set(['1']);
    toggleExpanded(original, '2');
    expect(original).toEqual(new Set(['1'])); // unchanged
  });

  it('leaves other entries untouched', () => {
    const next = toggleExpanded(new Set(['1', '2']), '2');
    expect(next).toEqual(new Set(['1']));
  });
});
