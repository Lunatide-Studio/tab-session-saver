import { describe, it, expect } from 'vitest';
import { buildSession, NO_GROUP_ID } from '../src/lib/session-model.js';
import { exportSessionToHtml, toSafeFilename } from '../src/lib/html-exporter.js';

const FIXED_NOW = new Date('2026-08-26T13:04:00-04:00');

function makeSampleSession() {
  const rawTabs = [
    { id: 1, url: 'https://a.com', title: 'A', active: true, pinned: false, index: 0, groupId: 100, windowId: 1 },
    { id: 2, url: 'https://b.com', title: 'B & "Bar"', active: false, pinned: false, index: 1, groupId: NO_GROUP_ID, windowId: 1 },
    { id: 3, url: 'https://c.com', title: 'C', active: false, pinned: true, index: 2, groupId: 100, windowId: 1 },
  ];
  const rawGroups = [{ id: 100, title: 'Work <Stuff>', color: 'blue', windowId: 1 }];
  return buildSession({ rawTabs, rawGroups, windowId: 1, now: FIXED_NOW });
}

describe('exportSessionToHtml', () => {
  it('produces a valid Netscape Bookmark File Format header', () => {
    const session = makeSampleSession();
    const html = exportSessionToHtml(session, { sessionName: 'My Session' });

    expect(html).toContain('<!DOCTYPE NETSCAPE-Bookmark-file-1>');
    expect(html).toContain('<TITLE>Bookmarks</TITLE>');
    expect(html).toContain('<H1>Bookmarks</H1>');
  });

  it('includes the session name as the top-level folder title', () => {
    const session = makeSampleSession();
    const html = exportSessionToHtml(session, { sessionName: 'My Session' });
    expect(html).toContain('<H3 ADD_DATE="');
    expect(html).toContain('>My Session</H3>');
  });

  it('falls back to a default session name when none is provided', () => {
    const session = makeSampleSession();
    const html = exportSessionToHtml(session);
    expect(html).toContain('>Tab Session</H3>');
  });

  it('creates a sub-folder for each non-empty tab group', () => {
    const session = makeSampleSession();
    const html = exportSessionToHtml(session, { sessionName: 'My Session' });
    // group title is HTML-escaped
    expect(html).toContain('>Work &lt;Stuff&gt;</H3>');
  });

  it('lists tabs within their group folder', () => {
    const session = makeSampleSession();
    const html = exportSessionToHtml(session, { sessionName: 'My Session' });
    expect(html).toContain('HREF="https://a.com"');
    expect(html).toContain('HREF="https://c.com"');
  });

  it('lists ungrouped tabs outside any group folder', () => {
    const session = makeSampleSession();
    const html = exportSessionToHtml(session, { sessionName: 'My Session' });
    expect(html).toContain('HREF="https://b.com"');
  });

  it('escapes HTML-unsafe characters in tab titles', () => {
    const session = makeSampleSession();
    const html = exportSessionToHtml(session, { sessionName: 'My Session' });
    expect(html).toContain('B &amp; &quot;Bar&quot;');
    expect(html).not.toContain('B & "Bar"<');
  });

  it('includes an ICON attribute when favIconUrl is present', () => {
    const rawTabs = [
      { id: 1, url: 'https://a.com', title: 'A', favIconUrl: 'https://a.com/favicon.ico', active: true, pinned: false, index: 0, groupId: NO_GROUP_ID, windowId: 1 },
    ];
    const session = buildSession({ rawTabs, rawGroups: [], windowId: 1, now: FIXED_NOW });
    const html = exportSessionToHtml(session);
    expect(html).toContain('ICON="https://a.com/favicon.ico"');
  });

  it('omits the ICON attribute when favIconUrl is absent', () => {
    const rawTabs = [
      { id: 1, url: 'https://a.com', title: 'A', active: true, pinned: false, index: 0, groupId: NO_GROUP_ID, windowId: 1 },
    ];
    const session = buildSession({ rawTabs, rawGroups: [], windowId: 1, now: FIXED_NOW });
    const html = exportSessionToHtml(session);
    expect(html).not.toContain('ICON=');
  });

  it('skips empty groups entirely (no dangling empty folder)', () => {
    const rawGroups = [{ id: 100, title: 'Empty Group', color: 'grey', windowId: 1 }];
    const session = buildSession({ rawTabs: [], rawGroups, windowId: 1, now: FIXED_NOW });
    const html = exportSessionToHtml(session);
    expect(html).not.toContain('Empty Group');
  });

  it('produces valid output for a session with zero tabs', () => {
    const session = buildSession({ rawTabs: [], rawGroups: [], windowId: 1, now: FIXED_NOW });
    const html = exportSessionToHtml(session, { sessionName: 'Empty' });
    expect(html).toContain('<!DOCTYPE NETSCAPE-Bookmark-file-1>');
    expect(html).toContain('>Empty</H3>');
  });

  it('derives ADD_DATE from the session capturedAt timestamp, in seconds', () => {
    const session = makeSampleSession();
    const html = exportSessionToHtml(session);
    const expectedSeconds = Math.floor(FIXED_NOW.getTime() / 1000);
    expect(html).toContain(`ADD_DATE="${expectedSeconds}"`);
  });
});

describe('toSafeFilename', () => {
  it('appends .html to a clean name', () => {
    expect(toSafeFilename('My Session')).toBe('My_Session.html');
  });

  it('replaces filesystem-illegal characters with a hyphen', () => {
    expect(toSafeFilename('Tab: Session/Test?')).toBe('Tab-_Session-Test-.html');
  });

  it('falls back to a default name when given an empty string', () => {
    expect(toSafeFilename('')).toBe('tab-session.html');
  });

  it('falls back to a default name when given undefined', () => {
    expect(toSafeFilename(undefined)).toBe('tab-session.html');
  });

  it('collapses internal whitespace runs into single underscores', () => {
    expect(toSafeFilename('My   Session   Name')).toBe('My_Session_Name.html');
  });
});
