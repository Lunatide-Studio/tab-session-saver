# Tab Session Saver — Project Context & Rules

Cross-browser Manifest V3 extension (`tab-session-saver`, ES modules, Node 18+ / 22) targeting **Chrome**, **Opera**, and **Firefox**. Captures all open tabs (active, inactive, pinned, and grouped) in the current window and saves them to a bookmarks folder or exports them as a Netscape Bookmark File Format HTML file.

## Commands

- **Install dependencies**: `npm ci` (prefer over `npm install` so installs match `package-lock.json` deterministically)
- **Generate manifests only (no dependencies)**: `npm run manifest` (or `:chrome`, `:opera`, `:firefox`)
- **Build (`dist/<target>/`)**: `npm run build` (or `:chrome`, `:opera`, `:firefox`), `npm run watch`
- **Lint**: `npm run lint` (`eslint src tests scripts`)
- **Test**: `npm test` (`vitest run`), `npm run test:watch`
- **Package (`web-ext-artifacts/`)**: `npm run package:firefox`, `npm run package:chrome`, `npm run package:opera` (build the target first)

## Project Architecture

- `src/background/background.js`: MV3 service worker (Chrome/Opera) and background script (Firefox). Owns tab/group capture (`CAPTURE_SESSION`), bookmark folder listing (`LIST_BOOKMARK_FOLDERS`), and bookmark creation (`SAVE_TO_BOOKMARKS`).
- `src/popup/` (`popup.html`, `popup.css`, `popup.js`): Thin UI/rendering layer. Handles user interaction, `browser.storage.local` preferences, and HTML export downloads (HTML export uses `Blob`/`URL.createObjectURL` in the popup page because MV3 service workers do not reliably retain object URLs).
- `src/lib/`:
  - **Pure logic (no DOM, no browser API calls)**: `session-model.js`, `html-exporter.js`, `bookmarks-tree.js`, `folder-picker-model.js`.
  - **Dependency-injected API wrappers (accept `bookmarksApi` / `storageApi` as parameters; no `webextension-polyfill` import)**: `bookmarks-saver.js`, `preferences.js`.
  - **Runtime feature detection**: `capabilities.js` (`hasTabGroups`, `hasDownloads`, `hasBookmarks`).
- `manifest.base.json` + `manifest.overrides/{chrome,opera,firefox}.json`: Merged into `dist/<target>/manifest.json` by `scripts/generate-manifest.js` (also invoked by `scripts/build.js`). Keep `version` in `package.json` and `manifest.base.json` in sync (`scripts/package-zip.js` reads from `package.json`).
- `tests/*.test.js`: Vitest unit tests covering `background.js` and `src/lib/*`. `src/popup/popup.js` DOM wiring intentionally has no automated `jsdom` tests and is verified manually using `SMOKE_TEST.md`.

## Coding Rules & Invariants

1. **Single extension API surface**: Import `browser` from `webextension-polyfill` only in `src/background/background.js` and `src/popup/popup.js`. Never reference `chrome.*` or global `browser.*` directly, and never import `webextension-polyfill` in `src/lib/`.
2. **Feature-detect, never browser-sniff**: Do not branch on browser name or version strings. Check capabilities via `src/lib/capabilities.js`.
3. **Never hardcode bookmark root names**: Chrome, Opera, and Firefox expose different bookmark root names and synthetic containers (e.g., Opera's Pinboard/Speed Dials). Derive tree structure dynamically in `src/lib/bookmarks-tree.js`, and wrap `bookmarks.create()` errors with actionable messages via `wrapBookmarksError()` in `src/lib/bookmarks-saver.js` instead of filtering by folder title.
4. **MV3 window resolution**: In `src/background/background.js`, resolve the active window with `browser.tabs.query({ active: true, currentWindow: true })`—never `browser.windows.getCurrent()`, which resolves against the service worker's own context rather than the caller's window in Chrome.
5. **Keep `src/lib/` unit-testable without DOM or module mocks**: Pure transforms take plain data; side-effecting helpers take their browser API object as a parameter.
6. **No orphan side effects before save**: Pending new folders (`src/lib/folder-picker-model.js`) and preference updates (`src/lib/preferences.js`) must only persist after a save succeeds.
7. **ESLint & conventions**: Follow `eslint.config.js` (`ecmaVersion: 2022`, ESM). Prefix intentionally unused arguments with `_` (`argsIgnorePattern: '^_'`). Preserve existing explanatory comments and JSDoc types.

## Verification & Current Project Notes

- Run `npm run lint`, `npm test`, and `npm run build` after code or manifest changes.
- Refer to `NEXT_STEPS.md` and `SMOKE_TEST.md` for manual cross-browser checks and open verification items before shipping.

## Studio Governance & Licensing (Lunatide Studio)

- **Publisher Identity:** **Lunatide Studio** (`https://github.com`, `lunatidestudio@proton.me`). Never include personal legal names or personal email addresses.
- **Licensing:** **All Rights Reserved / No License**. Never generate an open-source `LICENSE` file.
- **100% Local & Zero Telemetry:** Never add external analytics, telemetry, or cloud sync endpoints.
