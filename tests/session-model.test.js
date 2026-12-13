import { describe, it, expect } from 'vitest';
import {
  NO_GROUP_ID,
  normalizeTab,
  normalizeGroup,
  buildSession,
  countTabs,
  countGroups,
  defaultSessionName,
  extractSessionNamePrefix,
} from '../src/lib/session-model.js';

// Fixed clock for deterministic assertions.
const FIXED_NOW = new Date('2026-08-26T13:04:00-04:00');

describe('normalizeTab', () => {
  it('normalizes a fully-populated raw tab', () => {
    const raw = {
      id: 1,
      url: 'https://example.com',
      title: 'Example',
      favIconUrl: 'https://example.com/favicon.ico',
      active: true,
      pinned: false,
      discarded: false,
      index: 0,
      groupId: 7,
      windowId: 100,
    };
    expect(normalizeTab(raw)).toEqual({
      id: 1,
      url: 'https://example.com',
      title: 'Example',
      favIconUrl: 'https://example.com/favicon.ico',
      active: true,
      pinned: false,
      discarded: false,
      index: 0,
      groupId: 7,
    });
  });

  it('falls back to the URL when title is missing or empty', () => {
    const raw = { id: 2, url: 'https://example.com/page', title: '', active: false, pinned: false, index: 1 };
    expect(normalizeTab(raw).title).toBe('https://example.com/page');
  });

  it('falls back to "Untitled tab" when both title and url are missing', () => {
    const raw = { id: 3, active: false, pinned: false, index: 2 };
    expect(normalizeTab(raw).title).toBe('Untitled tab');
  });

  it('treats a missing groupId (Firefox) as NO_GROUP_ID', () => {
    const raw = { id: 4, url: 'https://example.com', active: false, pinned: false, index: 3 };
    expect(normalizeTab(raw).groupId).toBe(NO_GROUP_ID);
  });

  it('coerces missing favIconUrl to null rather than undefined', () => {
    const raw = { id: 5, url: 'https://example.com', active: false, pinned: false, index: 4 };
    expect(normalizeTab(raw).favIconUrl).toBeNull();
  });

  it('defaults index to 0 when not a number', () => {
    const raw = { id: 6, url: 'https://example.com', active: false, pinned: false };
    expect(normalizeTab(raw).index).toBe(0);
  });
});

describe('normalizeGroup', () => {
  it('normalizes a group with a title', () => {
    const raw = { id: 10, title: 'Research', color: 'blue', windowId: 100 };
    expect(normalizeGroup(raw, 1)).toEqual({ id: 10, title: 'Research', color: 'blue' });
  });

  it('falls back to a positional default title when untitled', () => {
    const raw = { id: 11, title: '', color: 'red', windowId: 100 };
    expect(normalizeGroup(raw, 2).title).toBe('Group 2');
  });

  it('coerces missing color to null', () => {
    const raw = { id: 12, title: 'Misc', windowId: 100 };
    expect(normalizeGroup(raw, 3).color).toBeNull();
  });
});

describe('buildSession', () => {
  const rawTabs = [
    { id: 1, url: 'https://a.com', title: 'A', active: true, pinned: false, index: 0, groupId: 100, windowId: 1 },
    { id: 2, url: 'https://b.com', title: 'B', active: false, pinned: false, index: 1, groupId: NO_GROUP_ID, windowId: 1 },
    { id: 3, url: 'https://c.com', title: 'C', active: false, pinned: true, index: 2, groupId: 100, windowId: 1 },
    { id: 4, url: 'https://d.com', title: 'D', active: false, pinned: false, index: 3, groupId: 200, windowId: 1 },
  ];
  const rawGroups = [
    { id: 100, title: 'Work', color: 'blue', windowId: 1 },
    { id: 200, title: '', color: 'grey', windowId: 1 },
  ];

  it('buckets tabs into their groups and preserves per-group order', () => {
    const session = buildSession({ rawTabs, rawGroups, windowId: 1, now: FIXED_NOW });

    expect(session.groups).toHaveLength(2);
    expect(session.groups[0].title).toBe('Work');
    expect(session.groups[0].tabs.map((t) => t.id)).toEqual([1, 3]);

    expect(session.groups[1].title).toBe('Group 2'); // untitled group falls back positionally
    expect(session.groups[1].tabs.map((t) => t.id)).toEqual([4]);
  });

  it('puts tabs with no matching group into ungroupedTabs', () => {
    const session = buildSession({ rawTabs, rawGroups, windowId: 1, now: FIXED_NOW });
    expect(session.ungroupedTabs.map((t) => t.id)).toEqual([2]);
  });

  it('treats a tab whose groupId does not match any known group as ungrouped', () => {
    const orphanTab = { id: 5, url: 'https://e.com', title: 'E', active: false, pinned: false, index: 4, groupId: 999, windowId: 1 };
    const session = buildSession({ rawTabs: [...rawTabs, orphanTab], rawGroups, windowId: 1, now: FIXED_NOW });
    expect(session.ungroupedTabs.map((t) => t.id)).toContain(5);
  });

  it('preserves original on-screen tab order in allTabs regardless of query order', () => {
    const shuffled = [rawTabs[2], rawTabs[0], rawTabs[3], rawTabs[1]];
    const session = buildSession({ rawTabs: shuffled, rawGroups, windowId: 1, now: FIXED_NOW });
    expect(session.allTabs.map((t) => t.id)).toEqual([1, 2, 3, 4]);
  });

  it('defaults to groupsSupported: true when not specified', () => {
    const session = buildSession({ rawTabs, rawGroups, windowId: 1, now: FIXED_NOW });
    expect(session.groupsSupported).toBe(true);
  });

  it('respects an explicit groupsSupported: false (e.g. Firefox without tabGroups API)', () => {
    const session = buildSession({ rawTabs, rawGroups: [], groupsSupported: false, windowId: 1, now: FIXED_NOW });
    expect(session.groupsSupported).toBe(false);
    expect(session.groups).toHaveLength(0);
    // All tabs should land in ungroupedTabs since no groups were provided.
    expect(session.ungroupedTabs).toHaveLength(rawTabs.length);
  });

  it('handles an empty window (no tabs) without throwing', () => {
    const session = buildSession({ rawTabs: [], rawGroups: [], windowId: 1, now: FIXED_NOW });
    expect(session.allTabs).toHaveLength(0);
    expect(session.groups).toHaveLength(0);
    expect(session.ungroupedTabs).toHaveLength(0);
  });

  it('stamps capturedAt as an ISO string derived from the injected clock', () => {
    const session = buildSession({ rawTabs, rawGroups, windowId: 1, now: FIXED_NOW });
    expect(session.capturedAt).toBe(FIXED_NOW.toISOString());
  });

  it('accepts an ISO string directly for `now` as well as a Date', () => {
    const iso = '2026-01-01T00:00:00.000Z';
    const session = buildSession({ rawTabs: [], rawGroups: [], windowId: 1, now: iso });
    expect(session.capturedAt).toBe(iso);
  });
});

describe('countTabs / countGroups', () => {
  it('count tabs and groups correctly', () => {
    const session = buildSession({
      rawTabs: [
        { id: 1, url: 'https://a.com', title: 'A', active: true, pinned: false, index: 0, groupId: 100, windowId: 1 },
        { id: 2, url: 'https://b.com', title: 'B', active: false, pinned: false, index: 1, groupId: NO_GROUP_ID, windowId: 1 },
      ],
      rawGroups: [{ id: 100, title: 'Work', color: 'blue', windowId: 1 }],
      windowId: 1,
      now: FIXED_NOW,
    });
    expect(countTabs(session)).toBe(2);
    expect(countGroups(session)).toBe(1);
  });
});

describe('defaultSessionName', () => {
  it('produces a stable, human-readable name from capturedAt', () => {
    const session = buildSession({ rawTabs: [], rawGroups: [], windowId: 1, now: FIXED_NOW });
    // FIXED_NOW is 2026-08-26 13:04 local time (America/New_York, -04:00).
    expect(defaultSessionName(session)).toMatch(/^Tab Session \d{4}-\d{2}-\d{2}_\d{2}-\d{2}$/);
  });

  it('defaults to the "Tab Session" prefix when no options are given', () => {
    const session = buildSession({ rawTabs: [], rawGroups: [], windowId: 1, now: FIXED_NOW });
    expect(defaultSessionName(session)).toMatch(/^Tab Session /);
  });

  it('uses a custom prefix when provided', () => {
    const session = buildSession({ rawTabs: [], rawGroups: [], windowId: 1, now: FIXED_NOW });
    expect(defaultSessionName(session, { prefix: 'Work Backup' })).toMatch(/^Work Backup \d{4}-\d{2}-\d{2}_\d{2}-\d{2}$/);
  });

  it('falls back to the default prefix when given a blank/whitespace prefix', () => {
    const session = buildSession({ rawTabs: [], rawGroups: [], windowId: 1, now: FIXED_NOW });
    expect(defaultSessionName(session, { prefix: '   ' })).toMatch(/^Tab Session /);
  });
});

describe('extractSessionNamePrefix', () => {
  it('strips a trailing auto-generated timestamp off a typed name', () => {
    expect(extractSessionNamePrefix('Work Backup 2026-08-26_23-04')).toBe('Work Backup');
  });

  it('strips the default prefix\'s own timestamp too', () => {
    expect(extractSessionNamePrefix('Tab Session 2026-01-01_00-00')).toBe('Tab Session');
  });

  it('returns the name as-is when there is no timestamp suffix to strip', () => {
    expect(extractSessionNamePrefix('Work Backup')).toBe('Work Backup');
  });

  it('trims surrounding whitespace', () => {
    expect(extractSessionNamePrefix('   Work Backup 2026-08-26_23-04   ')).toBe('Work Backup');
  });

  it('returns null for an empty string', () => {
    expect(extractSessionNamePrefix('')).toBeNull();
  });

  it('returns null for a whitespace-only string', () => {
    expect(extractSessionNamePrefix('   ')).toBeNull();
  });

  it('returns null for non-string input', () => {
    expect(extractSessionNamePrefix(undefined)).toBeNull();
  });

  it('does not strip a timestamp-shaped substring that is not at the very end', () => {
    expect(extractSessionNamePrefix('2026-08-26_23-04 Work Backup')).toBe('2026-08-26_23-04 Work Backup');
  });
});
