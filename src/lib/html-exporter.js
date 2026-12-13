/**
 * html-exporter.js
 *
 * Generates a standalone HTML export of a Session, using the Netscape
 * Bookmark File Format — the same format every major browser already uses
 * for bookmark import/export. Using it here means the exported file is also
 * re-importable into any browser's native "Import bookmarks from HTML" flow,
 * not just readable as a document.
 *
 * Pure string-building logic, no DOM/browser APIs — testable with plain
 * Session fixtures, same pattern as session-model.js.
 */

/**
 * Escape text for safe inclusion inside HTML content/attributes.
 * @param {string} value
 * @returns {string}
 */
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Netscape Bookmark File Format uses seconds-since-epoch for ADD_DATE.
 * @param {string} isoTimestamp
 * @returns {number}
 */
function toUnixSeconds(isoTimestamp) {
  const ms = Date.parse(isoTimestamp);
  return Number.isNaN(ms) ? Math.floor(Date.now() / 1000) : Math.floor(ms / 1000);
}

/**
 * Render a single tab as a Netscape-format bookmark entry (<DT><A ...>).
 * @param {import('./session-model.js').SessionTab} tab
 * @param {number} addDateSeconds
 * @param {string} indent
 */
function renderTabEntry(tab, addDateSeconds, indent) {
  const href = escapeHtml(tab.url);
  const title = escapeHtml(tab.title);
  const iconAttr = tab.favIconUrl ? ` ICON="${escapeHtml(tab.favIconUrl)}"` : '';
  return `${indent}<DT><A HREF="${href}" ADD_DATE="${addDateSeconds}"${iconAttr}>${title}</A>`;
}

/**
 * Render a folder (used for tab groups) containing a list of tab entries.
 * @param {string} title
 * @param {import('./session-model.js').SessionTab[]} tabs
 * @param {number} addDateSeconds
 * @param {string} indent
 */
function renderFolder(title, tabs, addDateSeconds, indent) {
  const inner = indent + '    ';
  const lines = [
    `${indent}<DT><H3 ADD_DATE="${addDateSeconds}">${escapeHtml(title)}</H3>`,
    `${indent}<DL><p>`,
    ...tabs.map((tab) => renderTabEntry(tab, addDateSeconds, inner)),
    `${indent}</DL><p>`,
  ];
  return lines.join('\n');
}

/**
 * Build the full Netscape Bookmark File Format document for a Session.
 *
 * Structure produced:
 *   - a top-level folder named after the session
 *     - one sub-folder per tab group (title = group title)
 *     - ungrouped tabs listed directly inside the top-level folder
 *
 * @param {import('./session-model.js').Session} session
 * @param {Object} [options]
 * @param {string} [options.sessionName] display name for the top-level folder;
 *                                        falls back to a generic label if omitted.
 * @returns {string} a complete, standalone HTML document
 */
export function exportSessionToHtml(session, options = {}) {
  const sessionName = options.sessionName ?? 'Tab Session';
  const addDateSeconds = toUnixSeconds(session.capturedAt);

  const sections = [];

  for (const group of session.groups) {
    if (group.tabs.length === 0) continue;
    sections.push(renderFolder(group.title, group.tabs, addDateSeconds, '        '));
  }

  const ungroupedEntries = session.ungroupedTabs.map((tab) =>
    renderTabEntry(tab, addDateSeconds, '        ')
  );

  const bodyParts = [...sections, ...ungroupedEntries].filter(Boolean);

  const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file.
     It will be read and overwritten. Do Not Edit! -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="${addDateSeconds}">${escapeHtml(sessionName)}</H3>
    <DL><p>
${bodyParts.join('\n')}
    </DL><p>
</DL><p>
`;

  return html;
}

/**
 * Convenience: derive a safe filename (with .html extension) from a session name.
 * Strips characters that are illegal or awkward across Windows/macOS/Linux filesystems.
 * @param {string} sessionName
 * @returns {string}
 */
export function toSafeFilename(sessionName) {
  const cleaned = String(sessionName ?? 'tab-session')
    .trim()
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, '_');
  return `${cleaned || 'tab-session'}.html`;
}
