# Tab Session Saver — CI Workflow

_Last updated: 2026-08-26_

`.github/workflows/ci.yml` runs on every push and PR targeting `main`,
plus manual triggering via the Actions tab (`workflow_dispatch`). This
doc explains what it runs, why it's structured the way it is, and the
verification already done on it.

---

## Status

Built and in place. YAML syntax validated. Every command the workflow
runs was dry-run locally, in the same order, on 2026-08-26 — see
[Local verification](#local-verification-2026-08-26) below for the exact
timings. Not yet confirmed against a real GitHub Actions run (no push/PR
has triggered it yet) — first real run should be sanity-checked against
these local numbers.

---

## Jobs

### 1. `manifest` — standalone, dependency-free sanity check

Runs `node scripts/generate-manifest.js` for all three targets, then
verifies each `dist/<target>/manifest.json` exists and parses as valid
JSON. **Deliberately has no `npm ci` step at all** — this project has
direct history of timeouts coming from `node_modules`/install
operations, never from manifest generation. Giving this job zero
dependency on `node_modules` makes that property provable in CI, not
just true by convention: if this job is ever slow, the regression is
categorically unrelated to dependency install/resolution.

### 2. `lint-and-test` — the one job that needs `node_modules`

`npm ci` → `npm run lint` → `npm test`. Uses `npm ci`, not
`npm install` — deterministic, matches `package-lock.json` exactly,
fails fast on drift instead of silently re-resolving and rewriting the
lockfile (see `README.md` / `SMOKE_TEST.md` for the same rationale
applied to local setup).

`actions/setup-node@v4`'s built-in `cache: 'npm'` caches `~/.npm` keyed
off `package-lock.json`, so repeat runs skip the network download
entirely and only pay the local extract/link cost.

### 3. `build` — full esbuild bundling, all three targets

Depends on `manifest` and `lint-and-test` both passing first
(`needs: [manifest, lint-and-test]`) — no point spending build time on
code already known to fail lint or tests. Runs `npm ci` again (separate
job = separate runner = separate `node_modules`), then `npm run build`,
then verifies every expected output file exists per target
(`manifest.json`, `background/background.js`, `popup/popup.js`,
`popup/popup.html`).

Also uploads `dist/` as a downloadable build artifact (14-day
retention) — lets you grab a built extension straight from the Actions
tab for manual smoke testing (`SMOKE_TEST.md`) without rebuilding
locally first, e.g. to sanity-check a PR before merging.

---

## Other structural choices

- **Concurrency cancellation**: superseded runs on the same branch/PR
  are cancelled automatically (`cancel-in-progress: true`) — avoids
  piling up redundant runs (and runner-minutes) when several commits
  land in quick succession.
- **`manifest` and `lint-and-test` have no dependency on each other** —
  GitHub Actions runs them in parallel, so wall-clock time is shorter
  than the sum of both jobs.
- **Explicit artifact-existence checks**, not just "the command exited
  0" — both `manifest` and `build` jobs verify the actual output files
  exist (and, for manifests, that they parse as valid JSON), catching a
  silent partial failure rather than trusting exit codes alone.

---

## Local verification (2026-08-26)

Every command each job runs was executed locally, in the same order, to
confirm none of it is broken or slow before relying on it in CI:

| Job | Commands | Result | Time |
|---|---|---|---|
| `manifest` | `node scripts/generate-manifest.js` + per-target JSON validation | ✅ all 3 targets valid | **0.58s** |
| `lint-and-test` | `npm ci` + `npm run lint` + `npm test` | ✅ lint clean, 60/60 tests passing | **~11s** (5s install + lint + tests) |
| `build` | `npm ci` + `npm run build` + artifact verification | ✅ all 3 targets built, all expected files present | **~6.5s** |

**~18s total** if run sequentially — and since `manifest` and
`lint-and-test` run in parallel on GitHub Actions, real wall-clock time
should be shorter than that sum.

These numbers were captured with a warm local npm cache. First real
GitHub Actions run will have a cold `actions/setup-node` cache (no prior
run to restore from), so expect the `lint-and-test` and `build` jobs'
install step to take longer on that first run — subsequent runs should
land close to the numbers above once the cache is warm.

---

## If it times out or fails in a real run

1. Check which job failed/hung in the Actions tab — `manifest`,
   `lint-and-test`, or `build`.
2. If `manifest` is ever slow: something is structurally wrong, since
   it has zero dependency-install exposure by design. Treat this as a
   high-priority bug, not a flaky-CI retry.
3. If `lint-and-test` or `build` is slow: most likely a cold npm cache
   or a registry/network issue on GitHub's side, not a workflow logic
   problem — check the "Install dependencies" step's duration
   specifically before assuming the workflow itself is broken.
4. Re-run locally with the same commands (see table above) to confirm
   whether the issue reproduces outside of GitHub Actions at all.

See [`NEXT_STEPS.md`](./NEXT_STEPS.md) for the project's broader
outstanding-work list.
