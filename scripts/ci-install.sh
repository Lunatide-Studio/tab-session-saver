#!/usr/bin/env bash
# ci-install.sh
#
# Wraps `npm ci` with a hard per-attempt timeout AND automatic retries.
#
# Why this exists: the CI workflow previously had NO timeout-minutes set
# anywhere. If `npm ci` ever hung on a flaky registry connection or DNS
# issue in a CI runner (which can behave very differently from a local
# sandbox), there was nothing forcing it to fail fast — it would run until
# GitHub Actions' own default job ceiling (360 minutes) finally killed it.
# That silent multi-hour hang is almost certainly what "keeps timing out"
# actually meant in practice, not a slow-but-finite install.
#
# This script is defense in depth, layered with (not a replacement for)
# `timeout-minutes:` set directly on the workflow's jobs/steps:
#   1. Each individual `npm ci` attempt is wrapped in the `timeout` command
#      (a hard OS-level kill, independent of npm's own retry/timeout config,
#      which can't be fully trusted to fire during e.g. a DNS-level hang).
#   2. Transient failures (registry blip, momentary network drop) get
#      retried automatically up to MAX_ATTEMPTS times, so a one-off flake
#      doesn't force a manual workflow re-run.
#   3. If all attempts are exhausted, it exits non-zero loudly and
#      immediately — no silent multi-hour hang, no ambiguity in the logs
#      about what happened or how many times it was tried.
#
# Usage:
#   bash scripts/ci-install.sh
#
# Env overrides (mainly for testing this script itself):
#   CI_INSTALL_MAX_ATTEMPTS   default 3
#   CI_INSTALL_TIMEOUT_SECONDS  default 180 (per attempt)
#   CI_INSTALL_RETRY_DELAY_SECONDS  default 5 (pause between attempts)

set -euo pipefail

MAX_ATTEMPTS="${CI_INSTALL_MAX_ATTEMPTS:-3}"
TIMEOUT_SECONDS="${CI_INSTALL_TIMEOUT_SECONDS:-180}"
RETRY_DELAY_SECONDS="${CI_INSTALL_RETRY_DELAY_SECONDS:-5}"

attempt=1
while (( attempt <= MAX_ATTEMPTS )); do
  echo "[ci-install] npm ci attempt ${attempt}/${MAX_ATTEMPTS} (hard timeout: ${TIMEOUT_SECONDS}s)..."

  # `timeout` sends SIGTERM at the deadline, then SIGKILL 10s later if the
  # process ignores it — npm/node can be slow to react to plain SIGTERM.
  if timeout --kill-after=10s "${TIMEOUT_SECONDS}s" npm ci --no-audit --no-fund; then
    echo "[ci-install] npm ci succeeded on attempt ${attempt}."
    exit 0
  fi

  status=$?
  if [ "$status" -eq 124 ]; then
    echo "[ci-install] attempt ${attempt} HUNG and was killed after ${TIMEOUT_SECONDS}s."
  else
    echo "[ci-install] attempt ${attempt} failed (exit code ${status})."
  fi

  if (( attempt < MAX_ATTEMPTS )); then
    echo "[ci-install] retrying in ${RETRY_DELAY_SECONDS}s..."
    sleep "${RETRY_DELAY_SECONDS}"
  fi

  attempt=$((attempt + 1))
done

echo "[ci-install] FAILED after ${MAX_ATTEMPTS} attempts. Giving up." >&2
exit 1
