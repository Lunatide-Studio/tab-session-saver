# Tab Session Saver — Manual Smoke Test Checklist

_Last updated: 2026-12-13_

Purpose: verify the parts that vitest mocks can't — real browser APIs,
real popup rendering, real bookmarks/downloads side effects — across
Chrome, Opera, and Firefox. This is next-step #1 in `NEXT_STEPS.md`.

**Run 2026-08-28**: completed across Chrome, Opera, and Firefox. No
issues in sections A-F AT THE TIME. One real finding in Opera (section
G/B overlap) — saving into certain Opera-specific bookmark roots
(Pinboard, and likely Speed Dials/Trash/similar) failed with an opaque
`Unknown error.` — now fixed with actionable error messages; see
`NEXT_STEPS.md` item #9 for the full writeup.

**Reported after that run (2026-08-29), in Chrome**: only a SINGLE tab
was actually captured/saved, regardless of how many tabs/groups were
really open in the window — a much more serious bug than it first looked
like (the popup's own summary line was already wrong before Save was
even clicked), root-caused to `background.js` resolving the wrong browser
window entirely. Now fixed — see `NEXT_STEPS.md` item #10 for the full
writeup.

**Run 2026-12-12 (live re-verification)**: both fixes confirmed live:
- **Chrome `158.0.8127.38`** (sections A & B, `NEXT_STEPS.md` item #10): full tab and group capture/save confirmed working end-to-end.
- **Opera `140.0.6074.36`** (sections D & G, `NEXT_STEPS.md` items #1 & #9): actionable `wrapBookmarksError()` message confirmed on Opera-specific bookmark roots, and `tabGroups` parity confirmed live.

Run this **after** `npm run build` (builds all three targets into
`dist/chrome`, `dist/opera`, `dist/firefox`).

Log results in the [Results Log](#results-log) table at the bottom as you
go — don't just fix-and-forget, since some of what you find here should
feed back into `NEXT_STEPS.md`.

---

## Setup

```bash
cd /workspace/tab-session-saver
npm ci
npm run build
```

`npm ci` (not `npm install`) — installs exactly what `package-lock.json`
specifies, so the build you're smoke-testing matches what CI/other
machines would produce. If you've just changed a dependency yourself,
run `npm install` once to update the lockfile, commit it, then `npm ci`
for the actual test run.

Confirm each target directory exists and has a manifest before loading:
```bash
ls dist/chrome/manifest.json dist/opera/manifest.json dist/firefox/manifest.json
```

---

## Loading the unpacked extension

### Chrome
1. Go to `chrome://extensions`
2. Enable **Developer mode** (top-right toggle)
3. Click **Load unpacked** → select `dist/chrome`
4. Confirm it appears with no red "Errors" badge

### Opera
1. Go to `opera://extensions`
2. Enable **Developer mode** (top-right toggle)
3. Click **Load unpacked** → select `dist/opera`
4. Confirm it appears with no error badge

### Firefox
1. Go to `about:debugging#/runtime/this-firefox`
2. Click **Load Temporary Add-on…**
3. Select `dist/firefox/manifest.json` (not the folder — Firefox wants the file)
4. Confirm it loads with no red error text
   - Note: temporary add-ons are removed when Firefox restarts — reload if
     you restart mid-testing.

---

## Test setup: build a realistic test window

Before running the cases below, open one browser window with:
- 2–3 **pinned** tabs
- 4–5 **ungrouped** regular tabs
- If tab groups are supported in this browser/version: **2 tab groups**,
  each with 2+ tabs, at least one group **collapsed**
- At least one tab with a long/unusual title (emoji, non-ASCII, very long
  string) to stress-test bookmark title handling
- At least one tab on a page with no favicon (e.g. `about:blank` or a
  local file) to stress-test the favicon-missing path

Reuse this same window shape across all three browsers so results are
comparable.

---

## Test cases

Run **all** of these in **each** browser (Chrome, Opera, Firefox) unless
marked browser-specific. Sections are lettered A-G alphabetically, which is
also their run order top-to-bottom — except section G (folder picker)
naturally overlaps with section B (Save to Bookmarks), so it's fine to
interleave those two rather than running strictly in order.

### A. Popup basics
- [ ] Click the toolbar icon → popup opens without console errors
      (check via right-click extension icon → Inspect popup, or
      about:debugging's Inspect for Firefox)
- [ ] **Summary line shows correct tab count, group count (if supported),
      and pinned count — cross-check against what you actually have
      open.** This is the FIRST place to catch the Chrome tab-count bug
      fixed in `NEXT_STEPS.md` item #10 — if this number is already
      wrong here, the fix didn't work; don't even bother checking the
      saved bookmarks yet, this is the earlier and more direct signal.
      Test with at least one tab group present, since that's the
      scenario that was actually reported broken (a window with 2 tab
      groups + several ungrouped tabs, 11 tabs total).
- [ ] Session name field is pre-filled with a sensible default
      (`Tab Session <timestamp>`)
- [ ] "Save Session" button is disabled while loading, enabled once the
      summary appears

### B. Save to Bookmarks
- [ ] Select "Bookmarks folder" (should be the default), click Save
- [ ] Status line shows a success message
- [ ] Open the browser's bookmarks manager — confirm:
  - [ ] A new top-level folder exists, named after the session name field
  - [ ] One sub-folder per non-empty tab group, correctly titled
  - [ ] Ungrouped tabs (including pinned ones) appear directly in the
        top-level folder, not nested in a group folder
  - [ ] Tab order within each folder matches the original left-to-right
        tab order
  - [ ] Titles and URLs are correct, including the long/unusual-title tab
        from setup
- [ ] Re-open the popup and save a **second** session — confirm it creates
      a **new** folder rather than overwriting/merging into the first
- [ ] For the "Save inside" folder picker specifically, see section G below
      — the picker itself (expandable tree, create-on-save) has its own
      dedicated test cases, since it's the newest and least-verified part
      of this flow.
- [ ] **Chrome specifically — count every bookmark actually created**
      against the real tab/group count from the window (see section A's
      note above). This is the direct verification for `NEXT_STEPS.md`
      item #10: previously only ONE tab total was ever saved here,
      regardless of the real count. Confirm ALL groups' sub-folders exist
      with the correct tabs inside them, and ALL ungrouped tabs are
      present too — not just the tab that happened to be active when you
      clicked the toolbar icon.

### C. Save as HTML file
- [ ] Select "HTML file", click Save
- [ ] Browser's native "Save As" dialog appears (from `saveAs: true`)
- [ ] Save it, then open the resulting `.html` file in the browser
- [ ] Confirm it renders as a bookmarks-style page with the session as a
      top-level heading, group sub-headings, and links for every tab
- [ ] Re-import the file via the browser's own "Import bookmarks from
      HTML" feature — confirm it imports without errors and preserves
      the folder structure (this is the real test of Netscape-format
      compliance, not just "does it render as HTML")

### D. Tab groups — browser-specific
- [ ] **Chrome**: confirm `tabGroups` permission prompt/behavior is
      normal, groups save correctly, including a **collapsed** group
- [ ] **Opera**: same as Chrome — this is the one path flagged in code
      comments as *unverified*, since Opera's `chrome.tabGroups` parity
      was assumed, not confirmed against Opera's own docs. Pay extra
      attention here.
- [ ] **Firefox**: check your installed Firefox version.
  - If **≥ 138**: groups should behave like Chrome/Opera above
  - If **< 138**: `tabGroups` API doesn't exist. Confirm the extension
    degrades gracefully — all tabs save as ungrouped, no error, no
    console warning beyond the expected "continuing without groups" log

### E. Edge cases
- [ ] Window with **zero** tab groups (all ungrouped) — saves fine,
      no empty group folders created
- [ ] Window with only **one** tab total
- [ ] Very long session name (100+ characters) in the text field — saved
      folder/filename doesn't break or get silently truncated in a
      confusing way
- [ ] Session name containing characters illegal in filenames
      (`\ / : * ? " < >`) — HTML export filename should sanitize these
      (see `toSafeFilename` in `src/lib/html-exporter.js`) rather than
      fail the download
- [ ] Trigger a save, then immediately close the popup before it finishes
      — does the bookmarks save still complete? (Tests whether the
      service worker survives popup closure mid-operation — a known MV3
      risk area)
- [ ] Deny/cancel the native "Save As" file dialog during HTML export —
      confirm the popup doesn't hang or show a false "success" status

### F. Console/manifest hygiene
- [ ] No errors in the background service worker / background page console
      on load, on popup open, or during any save
- [ ] No manifest warnings in `chrome://extensions` / `opera://extensions`
      / `about:debugging` (e.g. unused permissions, invalid keys)
- [ ] Confirm the extension's declared permissions match what's actually
      used — this is where the outstanding `storage` permission question
      from `NEXT_STEPS.md` #2 should get resolved one way or another

### G. Folder picker (expandable tree)

This is the newest, least-verified part of the flow — the flat `<select>`
originally shipped for the "Save inside" picker was replaced with a full
expandable tree plus create-on-save new-folder support. The DECISION logic
behind every case below is unit-tested (`tests/bookmarks-tree.test.js`,
`tests/folder-picker-model.test.js`) — what's NOT automated, and what this
section exists to cover, is whether the actual DOM wiring in `popup.js`
reflects those decisions correctly in a real browser.

**Opera-specific addition after the 2026-08-28 run**: Opera's tree
includes several Opera-proprietary roots (Pinboard, Speed Dials, Trash,
Unsynchronized Pinboard, Imported bookmarks, Unsorted bookmarks) that
`bookmarks.getTree()` lists as ordinary folders but `bookmarks.create()`
rejects writes into. This is expected/known now (see `NEXT_STEPS.md` item
#9) — when re-testing in Opera, deliberately select Pinboard (or one of
the others) and confirm the status line now shows an actionable message
(*"Couldn't create the ... folder here — this location may not support
new bookmarks. Try a different folder. (Browser said: ...)"*) instead of
the old bare `Unknown error.`. This is expected to fail the save (that's
an Opera platform limitation, not a bug we can prevent) — what's being
verified here is that the FAILURE is now well-explained, not that the
save unexpectedly starts succeeding.

- [ ] Opening the popup for the first time (no folder ever remembered):
      the tree shows "Top Level" selected/highlighted, all fetched folders
      present but collapsed
- [ ] Click a top-level folder's caret — it expands, showing its
      sub-folders (if any); click again — it collapses
- [ ] Click directly on a folder's name/row (not the caret) — it becomes
      selected (highlighted); clicking a different folder moves the
      selection, it doesn't add to it
- [ ] Select a **nested** folder (2+ levels deep), save a session, then
      close and re-open the popup — confirm that folder's entire ancestor
      path is now auto-expanded and it's still selected (this is
      `initialExpandedIds` + the remembered-folder logic working together)
- [ ] Keyboard nav: Tab to a folder row, press Enter or Space — same
      effect as clicking it
- [ ] Delete the currently-remembered folder from the browser's bookmarks
      manager (outside the extension), then re-open the popup — confirm it
      falls back to "Top Level" selected, no error, no console warning
      beyond the expected one
- [ ] Click "+ New Folder" — an inline text input appears where the
      button was; the button itself hides while this is active
- [ ] Type a name, then click the "×" cancel button — the input
      disappears, the "+ New Folder" button reappears, and the selection
      reverts to whatever folder was selected before you clicked
      "+ New Folder" (or Top Level, if nothing was selected)
- [ ] Type a name and click **Save Session** (Bookmarks destination) —
      confirm in the browser's bookmarks manager that:
  - [ ] The new folder was created with exactly the name you typed
  - [ ] The session's own folder was created INSIDE that new folder, not
        beside it
  - [ ] The new folder appears wherever you had the tree selected when you
        clicked "+ New Folder" (top-level if nothing was selected, or
        nested inside whichever folder was highlighted)
- [ ] Click "+ New Folder", type a name, but **close the popup without
      saving** — re-open the popup, check the bookmarks manager — confirm
      NO folder was created (this is the whole point of create-on-save:
      nothing should exist in real bookmarks from a cancelled/abandoned
      attempt)
- [ ] Click "+ New Folder" but leave the name blank, then click
      **Save Session** — confirm the status line shows a validation
      message ("New folder name cannot be empty") instead of attempting
      the save or silently doing nothing
- [ ] After a successful save into a newly-created folder, re-open the
      popup — confirm THAT new folder (not whatever was selected before
      creating it) is now the remembered/pre-selected one
- [ ] Switch the destination radio to "HTML file" — confirm the entire
      "Save inside" tree section (including the "+ New Folder" button)
      hides, since it's meaningless for an HTML export

---

## Results Log

Fill in as you test. Use ✅ pass / ❌ fail / ⚠️ pass-with-issue, and link
any bug found back to a `NEXT_STEPS.md` item (add a new one if needed).

| Test case | Chrome | Opera | Firefox | Notes / follow-up |
|---|---|---|---|---|
| A. Popup basics | ✅ | ✅ | ✅ | Chrome `158.0.8127.38` re-verified live 2026-12-12 (`NEXT_STEPS.md` item #10 resolved). |
| B. Save to Bookmarks | ✅ | ✅ | ✅ | Chrome `158.0.8127.38` re-verified live 2026-12-12 (`NEXT_STEPS.md` item #10 resolved). |
| C. Save as HTML file | ✅ | ✅ | ✅ | Live HTML export spot-check confirmed working 2026-12-13 after final build/packaging. |
| D. Tab groups | ✅ | ✅ | ✅ | Opera `140.0.6074.36` `tabGroups` parity verified live 2026-12-12 (`NEXT_STEPS.md` item #1). |
| E. Edge cases | ✅ | ✅ | ✅ | |
| F. Console/manifest hygiene | ✅ | ✅ | ✅ | |
| G. Folder picker (expandable tree) | ✅ | ✅ | ✅ | Opera `140.0.6074.36` error wrapping on Opera-specific roots verified live 2026-12-12 (`NEXT_STEPS.md` item #9 resolved). |

**Firefox version tested:** _____________ (passed 2026-08-28; exact version not recorded)
**Chrome version tested:** 158.0.8127.38 (re-verified 2026-12-12)
**Opera version tested:** 140.0.6074.36 (re-verified 2026-12-12)

---

## After this checklist

- Roll any ❌/⚠️ findings into `NEXT_STEPS.md` (new items, or upgrade
  existing ones from 🟡/🟢 to 🔴 if this reveals they're more urgent
  than expected).
- If Opera's tabGroups behavior (section D) turns out to genuinely mirror
  Chrome's, update the "unverified" comment in
  `src/lib/session-model.js` to reflect that it's now confirmed — and
  note the Opera version you tested against.
