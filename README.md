# Tab Session Saver

Save all open tabs (active, inactive, pinned, and grouped) from the
current browser window to a **bookmarks folder** or a standalone
**HTML file** — one extension, three browsers: **Chrome, Opera, and
Firefox**.

Tab groups are preserved as sub-folders/sub-sections when the browser
supports the tab-groups API; on browsers/versions that don't, tabs are
saved flat with no error or degraded experience.

---

## Status

Core save flow (capture window → normalize → save to Bookmarks **or**
export as HTML) is built, unit-tested, and manually smoke-tested across
Chrome, Opera, and Firefox — see [`SMOKE_TEST.md`](./SMOKE_TEST.md) for
the full checklist and results log. Full outstanding-work list lives in
[`NEXT_STEPS.md`](./NEXT_STEPS.md).

---

## Requirements

- [Node.js](https://nodejs.org/) 18+ (developed against v22)
- npm (bundled with Node)

No other tooling needed — `esbuild`, `vitest`, `eslint`, `web-ext`, and
`adm-zip` are all pulled in as dev dependencies.

---

## Getting started

```bash
git clone <this-repo>
cd tab-session-saver
npm ci
```

Uses `npm ci` rather than `npm install` — it installs exactly what
`package-lock.json` specifies (deterministic, and it fails loudly if
`package.json`/`package-lock.json` ever drift out of sync, instead of
silently re-resolving and rewriting the lockfile). If you're actively
adding or upgrading a dependency, use `npm install` instead — that's
the right tool for regenerating the lockfile; just remember to commit
the updated `package-lock.json`.

### Build

```bash
npm run build            # builds all three targets: chrome, opera, firefox
npm run build:chrome     # or just one target
npm run build:opera
npm run build:firefox
npm run watch            # builds all targets, then rebuilds on file changes
```

Output lands in `dist/<target>/`, one fully self-contained extension
directory per browser (its own `manifest.json`, bundled background
script, bundled popup, icons).

### Test

```bash
npm test          # runs the full vitest suite once
npm run test:watch  # re-runs on file changes
```

### Lint

```bash
npm run lint
```

### Package for distribution

```bash
npm run package:firefox   # web-ext build -> web-ext-artifacts/tab_session_saver-1.0.0.zip
npm run package:chrome    # -> web-ext-artifacts/tab_session_saver-chrome-1.0.0.zip
npm run package:opera     # -> web-ext-artifacts/tab_session_saver-opera-1.0.0.zip
```

Firefox packaging goes through `web-ext build` (AMO's own expected
tooling). Chrome and Opera don't need anything that specialized — both
just want a plain zip with `manifest.json` at the archive's root — so
`package:chrome`/`package:opera` use a small cross-platform script
(`scripts/package-zip.js`, via `adm-zip`) instead of a shell `zip -r`
call, so it works identically on Windows/macOS/Linux. Run the matching
`npm run build:<target>` first; the script checks `dist/<target>/` and
its `manifest.json` actually exist before zipping; it will not zip a
missing or incomplete build.

---

## Loading the extension for manual testing

Run `npm run build` first, then:

**Chrome**
1. `chrome://extensions`
2. Enable **Developer mode**
3. **Load unpacked** → select `dist/chrome`

**Opera**
1. `opera://extensions`
2. Enable **Developer mode**
3. **Load unpacked** → select `dist/opera`

**Firefox**
1. `about:debugging#/runtime/this-firefox`
2. **Load Temporary Add-on…**
3. Select `dist/firefox/manifest.json` (the file, not the folder)
4. Note: temporary add-ons are removed on Firefox restart — reload if
   you restart mid-session.

For a full manual test pass across all three browsers, follow
[`SMOKE_TEST.md`](./SMOKE_TEST.md).

---

## Project layout

```
src/
  background/background.js   MV3 service worker (Chrome/Opera) /
                              background script (Firefox). Captures the
                              current window's tabs+groups and owns the
                              bookmarks-writing path.
  popup/                      Extension toolbar popup (UI + HTML-export
                              download trigger — service workers can't
                              reliably hold a Blob/object URL, so the
                              popup page drives that part instead).
  lib/
    session-model.js          Pure data transform: raw browser tabs/groups
                               -> normalized Session object. No browser API
                               calls — unit-testable with plain objects.
    bookmarks-saver.js         Writes a Session into the bookmarks tree.
                                Wraps every bookmarks.create() failure with
                                an actionable message (see
                                wrapBookmarksError) instead of passing a
                                browser's raw, sometimes-opaque rejection
                                text straight through — e.g. Opera rejects
                                writes into its own proprietary bookmark
                                roots (Pinboard, etc.) with a bare
                                "Unknown error." Also rolls back partially
                                created folders via bookmarks.removeTree()
                                if a save fails mid-way.
    bookmarks-tree.js           Normalizes browser.bookmarks.getTree() into
                                 BOTH shapes the "Save inside" picker needs:
                                 a flat list (to validate a remembered
                                 folder id still exists) and a nested tree
                                 (to render the expandable-tree UI), plus
                                 expand/collapse and auto-expand-to-
                                 selection helpers. Chrome/Opera and
                                 Firefox structure their bookmarks roots
                                 differently, so none of this hardcodes
                                 root names/shape — only derives from
                                 what's actually returned.
    folder-picker-model.js      Pure state machine for the folder picker:
                                 an existing-folder selection vs. a
                                 pending, not-yet-created new folder
                                 (create-on-save, not on click — so
                                 cancelling the popup never leaves an
                                 orphan empty folder behind).
                                 resolveSaveTarget() translates either into
                                 exactly what bookmarks-saver.js needs.
    html-exporter.js           Renders a Session as a Netscape Bookmark
                                File Format HTML document (re-importable
                                by any browser's own bookmark importer).
    capabilities.js            Runtime feature-detection (tabGroups,
                                downloads, bookmarks) — never assume an
                                API exists just because of which browser
                                you think you're targeting.
    preferences.js              Persisted user preferences (session-name
                                 prefix, last-used bookmarks parent folder)
                                 via browser.storage.local, same
                                 dependency-injection pattern as
                                 bookmarks-saver.js — takes the storage API
                                 in as a parameter, no direct import.

tests/                Vitest unit tests, one file per src/ module above.

scripts/
  build.js             esbuild-based build script; merges manifest.base.json
                        with a per-target override and bundles src/ into
                        dist/<target>/.
  generate-manifest.js  Standalone, dependency-free manifest merge/write —
                        the logic build.js itself calls; also runnable on
                        its own via npm run manifest[:target] to verify a
                        manifest change without paying for a full bundle.
  package-zip.js        Zips a built dist/<target>/ into web-ext-artifacts/
                        for Chrome/Opera (npm run package:chrome/:opera).
                        Cross-platform (adm-zip), unlike a shell `zip -r`.
  generate-icons.py     Generates the placeholder toolbar icons in icons/.

manifest.base.json           Shared manifest fields across all targets.
manifest.overrides/
  chrome.json, opera.json, firefox.json
                              Per-target manifest overrides (e.g. Firefox's
                              browser_specific_settings.gecko.id, Chromium's
                              minimum_chrome_version).

dist/                 Build output — one full extension per target.
                       Regenerated by npm run build; not source.
web-ext-artifacts/     Packaged .zip output from npm run package:firefox /
                       :chrome / :opera.
```

---

## Design notes

- **One API surface, everywhere**: every browser-API call goes through
  [`webextension-polyfill`](https://github.com/mozilla/webextension-polyfill),
  imported directly in `src/background/background.js` and
  `src/popup/popup.js`. No file should ever reference `chrome.*` or
  `browser.*` directly — if you find one that does, that's a bug.
- **Feature-detect, never version-sniff**: `src/lib/capabilities.js` is
  the single source of truth for "does this browser support X right
  now" (tabGroups, downloads, bookmarks). Nothing branches on browser
  name or version string.
- **Pure logic stays pure**: `session-model.js` and `html-exporter.js`
  take plain data in, return plain data/strings out — no browser API
  calls inside them. That's what makes them trivially unit-testable
  with fixtures instead of mocks.
- **HTML export uses the Netscape Bookmark File Format** — the same
  format every major browser already uses for bookmark import/export —
  specifically so the exported file can be re-imported anywhere, not
  just opened and read.
- **v1 scope & preferences**:
  - **Current window only (v1)**: capturing across **all open windows** is
    intentionally deferred to **v2** to keep v1 focused and predictable.
  - **Inline preferences (no separate `options_ui` page in v1)**:
    session-name prefix and last-used bookmarks folder persist
    automatically in `browser.storage.local` after a successful save.

---

## Contributing / next steps

See [`NEXT_STEPS.md`](./NEXT_STEPS.md) for the current prioritized list
of what's left before v1, [`SMOKE_TEST.md`](./SMOKE_TEST.md) for the
manual cross-browser test checklist, and [`CI.md`](./CI.md) for what the
GitHub Actions workflow runs and how it's structured to avoid timeouts.

---

## Publisher & License

- **Publisher:** Lunatide Studio (`lunatidestudio@proton.me`)
- **Support:** [ko-fi.com/lunatidestudio](https://ko-fi.com/lunatidestudio)
- **License:** All Rights Reserved (no open-source license).
- **Privacy:** 100% local — zero analytics, telemetry, or cloud sync endpoints.
