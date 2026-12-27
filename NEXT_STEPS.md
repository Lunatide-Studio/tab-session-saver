# Tab Session Saver — Next Steps

_Last updated: 2026-12-12_

Status: core save flow (capture window → normalize → save to Bookmarks OR
export as HTML) is fully built, unit-tested (**180/180 passing** under
vitest), and builds cleanly for all three targets (`npm run build` →
`dist/chrome`, `dist/opera`, `dist/firefox`). Manually smoke-tested across
Chrome, Opera, and Firefox (2026-08-28) — see item #1 below.

✅ **Live re-verification completed (2026-12-12):** both previously
unverified fixes plus Opera `tabGroups` parity have now been confirmed
against real browser installs (see `SMOKE_TEST.md`):
  - **Chrome `158.0.8127.38` (item #10)**: multi-tab/multi-group window
    capture & save confirmed working end-to-end.
  - **Opera `140.0.6074.36` (item #9 & section D)**: actionable error
    wrapping on Opera-specific bookmark roots and `tabGroups` parity
    both confirmed live.

Every 🔴 item is done and live-verified across Chrome, Opera, and
Firefox. Since the last major update: `storage` permission is actually
used (session-name prefix + last-used bookmarks folder); the bookmarks
parent-folder picker is a full expandable tree with create-on-save
new-folder support (item #4); all three browser targets have one-command
packaging scripts; icons are real artwork, not placeholders.

---

## 🔴 Should do before calling this "done"

1. ~~Real device/browser verification~~ — **DONE** (2026-08-28). Manual
   smoke test run per `SMOKE_TEST.md` across Chrome, Opera, and Firefox.
   Core save flow (bookmarks + HTML export) confirmed working correctly in
   all three — example real folder produced:
   `Tab Session 2026-08-27_17-53`. No issues found in sections A-F.

   One real finding, in Opera only, now fixed — see item #9 below for the
   full writeup: selecting certain Opera-specific bookmark roots
   (Pinboard, and likely Speed Dials/Trash/similar) as the "Save inside"
   target failed with an opaque `Unknown error.` message, because Opera
   exposes these as ordinary-looking folders via `bookmarks.getTree()`
   but rejects writes into them at `bookmarks.create()` time. Error
   messages across the whole bookmarks-save path are now wrapped to be
   actionable instead of passing the browser's raw text through.

   Opera's `tabGroups` API parity with Chrome (previously flagged as
   unverified) was explicitly confirmed live on **Opera `140.0.6074.36`**
   (2026-12-12) — see `SMOKE_TEST.md` section D.

2. ~~`storage` permission is declared but unused~~ — **DONE** (2026-08-26).
   `src/lib/preferences.js` now uses `browser.storage.local` to remember the
   user's preferred session-name *prefix* (e.g. "Work Backup") across popup
   opens — not the full timestamped name, since that's only ever useful once.
   Popup loads it on open, pre-fills the session-name field, and saves back
   only the prefix portion (auto-generated timestamp stripped) after a
   successful save. 20 new tests added (`tests/preferences.test.js` +
   additions to `tests/session-model.test.js`), 80/80 passing.

3. ~~Chrome/Opera packaging scripts don't exist~~ — **DONE** (2026-08-27).
   Added `npm run package:chrome` / `package:opera`, backed by a new
   `scripts/package-zip.js`. Deliberately a small cross-platform Node
   script (via `adm-zip`, added as a direct devDependency) rather than a
   shell `zip -r` call, matching this project's existing build tooling
   (`build.js`, `generate-manifest.js`) — a bare `zip` CLI invocation
   would silently fail on a Windows dev machine without Git Bash/WSL.
   Verified: both scripts run end-to-end, output lands in
   `web-ext-artifacts/tab_session_saver-<target>-0.1.0.zip`, and the zip's
   internal structure was inspected directly (`unzip -l`) to confirm
   `manifest.json` sits at the archive's root — not nested inside a
   `chrome/`/`opera/` subfolder — which is what both Chrome Web Store and
   Opera Addons require. Also verified all three error paths: no target
   argument, an invalid target, and a missing/incomplete `dist/<target>/`
   (each exits 1 with a clear message rather than zipping something
   broken or nothing at all).

4. ~~No parent-folder picker for bookmarks save~~ — **DONE** (2026-08-27).
   Originally shipped as a flat, indented `<select>`; later upgraded to a
   full **expandable tree** with **create-new-folder-on-save**, per four
   explicit decisions made along the way:
     1. Remember the last-used folder across popup opens.
     2. Pre-select that folder by default; silently fall back to Top Level
        if it was deleted since (never errors, never attaches to a
        same-named-but-different folder).
     3. UI shape: an actual expandable tree (not a flat dropdown) — click
        a node to select it, click its caret to expand/collapse; the path
        down to the pre-selected folder auto-expands on open, everything
        else starts collapsed.
     4. "+ New Folder" creates ON SAVE, not immediately on click — typing a
        name only holds it as pending UI state, anchored under whatever
        folder is currently selected (or Top Level). Nothing touches real
        bookmarks until "Save Session" is clicked, so cancelling the popup
        never leaves an orphan empty folder behind.

   Built in three layers, each independently verified before moving to the
   next:
     - **Pure logic** (no DOM, no browser API calls): `src/lib/bookmarks-tree.js`
       gained `buildFolderTree` (nested structure for the tree UI, alongside
       the original flat `flattenBookmarkFolders` used to validate a
       remembered folder id still exists), `findAncestorPath` /
       `initialExpandedIds` (auto-expand-path-to-selection),
       `toggleExpanded`, and `resolvePreselectedFolderId` (extracted as its
       own testable function specifically so the "deleted folder falls back
       to Top Level" decision doesn't only live inside untested DOM code).
       `src/lib/folder-picker-model.js` (new) is the full picker state
       machine — `existing` selection vs. `pending-new` folder,
       `resolveSaveTarget` translates either into exactly what
       `bookmarks-saver.js` needs.
     - **bookmarks-saver.js**: extended to accept `newFolderName` — creates
       that folder FIRST (nested under `parentFolderId`, or top-level), then
       uses ITS real id as the session's actual parent. Returns
       `newFolderId` in the result so the caller can remember the real
       folder, not the pending pre-save state.
     - **DOM wiring** (`popup.html` / `popup.css` / `popup.js`): thin
       rendering layer only — every decision above lives in the pure
       modules; popup.js just calls them and reflects the result. Old flat
       `<select>` fully removed, not left running alongside the tree.

   `background.js`'s `LIST_BOOKMARK_FOLDERS` message now returns both
   `folders` (flat, for validation) and `tree` (nested, for rendering) from
   one `bookmarks.getTree()` call, so the two shapes can never disagree.

   62 new tests added across this work (`tests/bookmarks-tree.test.js`,
   `tests/folder-picker-model.test.js`, plus additions to
   `tests/bookmarks-saver.test.js`, `tests/background.test.js`, and
   `tests/preferences.test.js`), **166/166 passing**. Every pure-logic
   module was also mutation-tested (a bug deliberately injected, confirmed
   the relevant test actually fails, then reverted) rather than trusted on
   green-suite output alone.

   **Known, accepted gap, unchanged from the original flat-picker version**:
   `popup.js`'s actual DOM wiring (clicking a tree node, expanding/
   collapsing, typing a new-folder name, save-button behavior) has NO
   automated test — `jsdom` isn't installed and this project deliberately
   chose "pure logic tested, DOM glue manually smoke-tested" over adding a
   DOM-testing dependency for this one feature. See `SMOKE_TEST.md`'s new
   "G. Folder picker (expandable tree)" section for the manual coverage
   that fills this gap.

---

## 🟡 Worth doing soon

5. ~~**Scope is locked to "current window only"**~~ — **DECIDED (v1: current window only; all-windows deferred to v2)** (`2026-12-12`).
   `session-model.js` / `background.js` deliberately capture only the
   active window in v1; multi-window capture is explicitly deferred to
   v2 and documented in [`README.md`](./README.md#design-notes).

6. ~~**No options page**~~ — **DECIDED (keep preferences inline in popup for v1)** (`2026-12-12`).
   No `options_ui` page will be added in v1. Both user preferences
   (session-name prefix and last-used bookmarks parent folder) already
   auto-save inline in `popup.js` via `browser.storage.local` after a
   successful save.

7. ~~README missing~~ — **DONE** (2026-08-26). `README.md` now covers
   setup (`npm ci`), build, test, lint, packaging, and loading each
   `dist/<target>/` as an unpacked/temporary extension. `SMOKE_TEST.md`
   covers the manual cross-browser test pass.

8. ~~CI doesn't exist~~ — **DONE** (2026-08-26). `.github/workflows/ci.yml`
   runs manifest generation, lint, unit tests, and a full 3-target build
   on every push/PR, plus manual triggering. Dry-run verified locally —
   see `CI.md` for the breakdown and timing.

9. ~~Opera: saving into certain bookmark roots (Pinboard, etc.) fails with
   an opaque "Unknown error."~~ — **DONE** (2026-08-28). Found during the
   manual smoke test (item #1): Opera's "Save inside" tree lists several
   Opera-specific roots alongside the normal ones — Bookmarks bar,
   Imported bookmarks, **Pinboard**, Speed Dials, Trash, Unsorted
   bookmarks, Unsynchronized Pinboard, Other bookmarks. Selecting Pinboard
   and saving failed with `Couldn't save to bookmarks: Unknown error.`

   Root cause: `bookmarks.getTree()` lists these Opera-proprietary
   containers as if they were ordinary writable folders (they have the
   same `children` array shape `bookmarks-tree.js` uses to identify a
   folder — see that file's own "never hardcode root names" design,
   which is why the picker shows them at all), but `bookmarks.create()`
   rejects a write into them at save time with a bare, unhelpful
   `Error: Unknown error.` — that generic wording comes from Opera's own
   Chromium-based `runtime.lastError` text, not from anything in this
   codebase.

   Deliberately did NOT fix this by hardcoding "Pinboard" (or any other
   root name) into an exclusion list — that would contradict
   `bookmarks-tree.js`'s whole design principle, and Opera could rename,
   localize, or add more of these synthetic containers in a future
   version, silently breaking a name-based filter. Instead,
   `src/lib/bookmarks-saver.js` now wraps every `bookmarksApi.create()`
   call (folder creation AND individual tab bookmarks, including the
   create-on-save new-folder path) so a rejection becomes an actionable
   message:

   > Couldn't create the "Work Session" folder here — this location may
   > not support new bookmarks. Try a different folder. (Browser said:
   > "Unknown error.")

   The original browser error is preserved twice — inline in the message
   text (visible without inspecting `.cause`, e.g. if a user copies the
   status text into a bug report) and via `.cause` (for `background.js`'s
   own `console.error` logging) — so nothing is silently lost, it's just
   not the first/only thing the user sees.

   14 new tests added to `tests/bookmarks-saver.test.js` — direct
   coverage of the new `wrapBookmarksError()` helper (now exported,
   same "pure decision, unit-testable on its own" pattern as
   `bookmarks-tree.js`'s `resolvePreselectedFolderId`) plus integration
   tests confirming `saveSessionToBookmarks` wraps a failure at each of
   its three `bookmarksApi.create()` call sites — the top-level session
   folder, a group sub-folder, an individual tab bookmark — and the
   create-on-save new-folder path. **179/179 passing.** Mutation-tested
   the fix itself (deliberately removed the `.cause` assignment, confirmed
   4 tests correctly failed, restored, back to 32/32 in that file) —
   same rigor applied to every other pure-logic module in this project.

   Re-verified live against **Opera `140.0.6074.36`** (2026-12-12) —
   confirmed the actionable wrapped message appears as designed.

10. ~~Chrome: only ONE tab was ever saved, regardless of how many were
    actually open, including tab groups~~ — **DONE, and fixed** (2026-08-29).
    Real bug, confirmed live in Chrome. Example report: a window with a
    "snow" group (2 tabs), a "w3schools" group (3 tabs), and 6 ungrouped
    tabs (11 total) — the popup's own summary line already showed the
    wrong count before Save was even clicked, so this was a CAPTURE bug,
    not a save-logic bug (confirmed by first reproducing the exact
    scenario against `buildSession()`/`saveSessionToBookmarks()` directly
    with correct input — both handled 11 tabs / 2 groups perfectly, which
    ruled out session-model.js and bookmarks-saver.js entirely and pointed
    at `captureCurrentWindowSession()` in `background.js` instead).

    Root cause: `captureCurrentWindowSession()` called
    `browser.windows.getCurrent()` to figure out which window to read tabs
    from. That API resolves relative to the CALLING context — but this
    code runs inside the MV3 background service worker, which has no
    "current window" of its own the way a popup or a tab does. In Chrome
    specifically, this silently resolved to the wrong window (sometimes
    one with as little as a single tab) with **no error at all** —
    `buildSession()` then happily built a valid-looking Session out of
    whatever tabs that wrong window happened to have, which is exactly
    why the popup summary line already looked wrong before any save
    logic ran.

    Fix: replaced the `windows.getCurrent()` call with
    `browser.tabs.query({ active: true, currentWindow: true })` in a new
    `resolveCurrentWindowId()` function — `currentWindow: true` resolves
    against the message's real calling context in Chrome/Opera/Firefox
    alike, not the service worker's own ambient state, which is exactly
    what `windows.getCurrent()` lacked here. Throws a clear error (rather
    than silently falling back to some other window) if no active tab can
    be found at all, since a silent wrong-window fallback is the exact
    failure mode this fix exists to eliminate.

    `tests/background.test.js` updated to match: the mock no longer
    stubs `windows.getCurrent` (removed entirely — background.js doesn't
    call it anymore), added a `wireTabsQuery()` helper that returns the
    active tab for the `{active, currentWindow}` shape and the full tab
    list for the `{windowId}` shape (mirroring how real browsers answer
    two differently-shaped queries about the same window), and added a
    dedicated regression test reproducing the exact reported scenario
    (2+3 grouped tabs across 2 groups + 6 ungrouped = 11 total) directly
    against `captureCurrentWindowSession()` — not just against
    `buildSession()` in isolation, since the bug was in the capture step,
    not the transform step. **180/180 passing.** Mutation-tested:
    reintroduced a wrong-window-resolution bug, confirmed 5 tests
    correctly failed (including the exact regression test), restored,
    back to 19/19 in that file.

    Re-verified live against **Chrome `158.0.8127.38`** (2026-12-12) —
    confirmed the popup summary line and saved bookmarks folder both
    reflect all open tabs and tab groups accurately.

---

## 🟢 Nice-to-have / can wait

- **Icon artwork padding — PARTIALLY FIXED (`icon16.png` & `icon48.png` tightened 2026-12-12; `icon128.png` awaits 512px master if desired).**
  Originally measured (`alpha > 16` visible glyph vs. full canvas):
    - `icon16.png`: 9×9 visible content in 16×16 (56% filled)
    - `icon48.png`: 25×24 visible content in 48×48 (52% filled)
    - `icon128.png`: 64×64 visible content in 128×128 (50% filled)
  **Updated 2026-12-12:** Tight-cropped the centered 64×64 glyph region
  (`(31, 31, 97, 97)`) from `icons/icon128.png` and Lanczos-downscaled it
  to regenerate `icon16.png` (14×14 visible = **87.5% filled**) and
  `icon48.png` (44×44 visible = **91.7% filled**). Left `icon128.png`
  native to avoid 2× upscale blur since `icon-512x512 v3.png` is not in
  the workspace; if the 512px v3 master is supplied later, `icon128.png`
  can be tightened with the same downscale pass.

- ~~Confirm Opera's `chrome.tabGroups` parity is real, not assumed~~ —
  **DONE** (2026-12-12, confirmed live on Opera `140.0.6074.36`).
- ~~Icon polish~~ — **DONE** (2026-08-27). Placeholder icons from
  `scripts/generate-icons.py` replaced with real artwork. Process:
    - Real replacement artwork was uploaded (`favicon-16x16.png`,
      `favicon-32x32.png`, `favicon-48x48.png`, `icon-512x512.png`);
      verified all four uploads' actual pixel dimensions matched their
      filenames (no mismatches).
    - Found the original `icon-512x512.png` (and the smaller favicon
      files) had **no alpha channel** — flat RGB with an opaque
      background. Corner-pixel sampling showed the backgrounds were NOT
      uniform solid colors either (opposite corners differed by 30-60
      grey levels on the 48px and 512px versions) — consistent with a
      gradient/shadow, not a flat fill — so automatically chroma-keying
      them to transparent was ruled out as unsafe (would've looked fine
      on 2 of the 4 files, visibly wrong on the other 2).
    - A corrected `icon-512x512 v3.png` was uploaded to fix this: real
      `RGBA` with a genuinely transparent background (82% of the canvas
      at alpha=0), and the opaque artwork itself pixel-identical to the
      original v1 master (0 of 162 sampled points differed) — same
      design, just correctly keyed this time.
    - Generated `icon16.png` / `icon48.png` / `icon128.png` via Lanczos
      downscale from the v3 master, copied into
      `tab-session-saver/icons/` under the project's existing naming
      convention (replacing the placeholders — nothing else left in that
      folder), all confirmed `RGBA` with transparency preserved through
      the resize (corner alpha=0 on all three sizes).
    - Verified end-to-end: fresh `npm run build` succeeded for all 3
      targets, each `dist/<target>/icons/` byte-for-byte matches the new
      source icons, manifest icon references in all 3 built manifests
      resolve correctly, full suite **166/166 passing**, lint clean.
    - Original source uploads and intermediate `/tmp/` resize candidates
      were deleted afterward — nothing left in `/workspace/` or `/tmp/`
      but the final files actually in `icons/`.
- Handle the "0 tabs" / single-tab edge case in the popup summary text
  (currently untested live for 0 tabs; `describeCounts` singular/plural logic
  handles `0 tabs` / `1 tab` cleanly by inspection).
- ~~Add rollback/retry handling if `bookmarks.create` fails partway through
  a multi-group save~~ — **DONE** (`2026-12-12`).
  `saveSessionToBookmarks()` in `src/lib/bookmarks-saver.js` now tracks
  the outermost created folder (`newFolderId` for create-on-save, or
  `topFolderId` otherwise) and calls `bookmarksApi.removeTree()` on
  mid-save failure so partial folder trees are not left behind. Best-effort
  cleanup never masks the original wrapped error if `removeTree` is absent
  or rejects. Covered by 5 new tests in `tests/bookmarks-saver.test.js`.

---

## Suggested order of attack

All 🔴 items, Priority 1 live re-verifications, and Priority 2 v1 scope/reliability updates are done (`2026-12-12`):

1. ~~**Re-verify item #10 live in Chrome first.**~~ — **DONE** (2026-12-12, Chrome `158.0.8127.38`).
2. ~~**Re-verify Opera's Pinboard error-wrapping fix (item #9).**~~ — **DONE** (2026-12-12, Opera `140.0.6074.36`).
3. ~~**Confirm Opera `tabGroups` parity (section D).**~~ — **DONE** (2026-12-12, Opera `140.0.6074.36`).
4. ~~**Priority 2 decisions & reliability**~~ — **DONE** (`2026-12-12`): all-windows capture deferred to v2 (#5), preferences kept inline in popup (#6), `icon16.png` & `icon48.png` tight-cropped, and `bookmarks.removeTree()` rollback cleanup added to `bookmarks-saver.js`.
5. **Remaining optional polish before store submission:** supply `icon-512x512 v3.png` if you also want `icon128.png` tight-cropped without upscaling, record exact Firefox version in `SMOKE_TEST.md`, and run `npm run package:{chrome,opera,firefox}` once ready to pack release zips.
