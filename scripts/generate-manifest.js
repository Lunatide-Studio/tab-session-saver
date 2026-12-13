#!/usr/bin/env node
/**
 * generate-manifest.js
 *
 * Standalone MV3 manifest generator — deliberately decoupled from
 * scripts/build.js's esbuild bundling step, and deliberately dependency-free
 * (only Node's built-in fs/path modules — no esbuild, no node_modules
 * resolution beyond core Node). That's the whole point: manifest generation
 * should never be able to inherit a timeout risk from bundling, npm install,
 * or anything else. It reads two small JSON files and writes one. That's it.
 *
 * Usage (as a CLI):
 *   node scripts/generate-manifest.js              -> generates all 3 targets
 *   node scripts/generate-manifest.js chrome        -> just one target
 *   node scripts/generate-manifest.js opera firefox -> any subset, in order
 *
 * Usage (as a module — this is what scripts/build.js does, so the merge
 * logic lives in exactly ONE place and the two scripts can never drift):
 *   import { mergeManifest, writeManifest } from './generate-manifest.js';
 *
 * Each target is generated as its own independent step: one file read, one
 * shallow merge, one file write, wrapped in try/catch by the CLI runner. If
 * one target's override file is missing or malformed, the others still
 * complete — a single bad target can never block or slow down the rest.
 *
 * This script intentionally does NOT bundle background/popup JS (that's
 * esbuild's job in scripts/build.js). Run it alone when you only need to
 * verify or regenerate manifests — e.g. after editing manifest.base.json or
 * a manifest.overrides/*.json file — without paying the cost of a full
 * rebuild.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

export const ALL_TARGETS = ['chrome', 'opera', 'firefox'];

/**
 * Reads and parses one JSON file, with a clear error message pointing at
 * the exact path if it's missing or malformed — no bare "Unexpected token"
 * stack traces to decode later.
 */
function readJson(filePath, { required = true } = {}) {
  if (!existsSync(filePath)) {
    if (required) {
      throw new Error(`generate-manifest: required file not found: ${filePath}`);
    }
    return null;
  }
  try {
    return JSON.parse(readFileSync(filePath, 'utf-8'));
  } catch (err) {
    throw new Error(`generate-manifest: failed to parse ${filePath}: ${err.message}`);
  }
}

/**
 * Strips "_comment"-style documentation keys before merging — these exist
 * purely to explain *why* an override exists in manifest.overrides/*.json,
 * and have no place in a real, shippable manifest.json.
 */
function stripCommentKeys(obj) {
  return Object.fromEntries(Object.entries(obj).filter(([key]) => !key.startsWith('_')));
}

/**
 * Builds the final manifest for one target: base + override, override wins
 * on any shared top-level key. Deliberately a shallow merge (not a deep
 * merge) — every current override (permissions, background, etc.) either
 * fully replaces a base key or doesn't touch it at all, and a shallow merge
 * keeps this file's behavior trivially easy to reason about. If a future
 * override ever needs to ADD to a base array/object rather than replace it,
 * that's a deliberate follow-up change, not something to guess at now.
 *
 * Exported so scripts/build.js can call this exact same logic — there is
 * only ever ONE place that knows how base + override combine.
 *
 * @param {string} target - one of ALL_TARGETS
 * @returns {object} the merged manifest, NOT yet written to disk
 */
export function mergeManifest(target) {
  const basePath = path.join(ROOT, 'manifest.base.json');
  const overridePath = path.join(ROOT, 'manifest.overrides', `${target}.json`);

  const base = readJson(basePath, { required: true });
  const override = readJson(overridePath, { required: false });

  if (override === null) {
    console.warn(`[manifest:${target}] no override file at ${overridePath} — using base manifest only.`);
    return base;
  }

  return { ...base, ...stripCommentKeys(override) };
}

/**
 * Merges and writes the manifest for exactly one target to dist/<target>/manifest.json.
 * Exported for reuse by scripts/build.js. Does NOT catch errors itself —
 * callers decide whether one target's failure should block others (the CLI
 * runner below does not; scripts/build.js currently does, matching its
 * existing all-or-nothing behavior for the rest of the build).
 *
 * @param {string} target - one of ALL_TARGETS
 * @returns {object} the merged manifest that was written
 */
export function writeManifest(target) {
  const merged = mergeManifest(target);
  const outDir = path.join(DIST, target);
  mkdirSync(outDir, { recursive: true });

  const outPath = path.join(outDir, 'manifest.json');
  writeFileSync(outPath, JSON.stringify(merged, null, 2) + '\n');

  console.log(`[manifest:${target}] wrote ${path.relative(ROOT, outPath)}`);
  return merged;
}

// ---------------------------------------------------------------------------
// CLI entry point — only runs when this file is executed directly
// (`node scripts/generate-manifest.js`), NOT when imported as a module by
// scripts/build.js. This is what lets manifest generation run standalone,
// independent of and much faster than a full build.
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const args = argv.slice(2).filter((a) => !a.startsWith('--'));
  return args.length > 0 ? args : ALL_TARGETS;
}

function runCli() {
  const targets = parseArgs(process.argv);

  const unknown = targets.filter((t) => !ALL_TARGETS.includes(t));
  if (unknown.length > 0) {
    console.error(`Unknown target(s): ${unknown.join(', ')}. Expected one of: ${ALL_TARGETS.join(', ')}`);
    process.exit(1);
  }

  let failures = 0;

  for (const target of targets) {
    try {
      writeManifest(target);
    } catch (err) {
      failures++;
      console.error(`[manifest:${target}] FAILED: ${err.message}`);
      // Deliberately continue to the next target rather than exiting —
      // one broken override file should never block the others when
      // running this standalone.
    }
  }

  if (failures > 0) {
    console.error(`\n${failures} of ${targets.length} target(s) failed.`);
    process.exit(1);
  }
}

const isMainModule = path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url);
if (isMainModule) {
  runCli();
}
