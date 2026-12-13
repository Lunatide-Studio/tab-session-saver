#!/usr/bin/env node
/**
 * package-zip.js
 *
 * Zips a built dist/<target>/ directory into web-ext-artifacts/, for
 * distribution targets that just want a plain zip — Chrome Web Store and
 * Opera Addons both accept "zip the extension's root folder" with no
 * special tooling required (unlike Firefox/AMO, which wants web-ext's own
 * build step — see package:firefox in package.json, unchanged by this
 * script).
 *
 * Usage:
 *   node scripts/package-zip.js chrome
 *   node scripts/package-zip.js opera
 *
 * Deliberately a small Node script, not a shell one-liner (e.g. `zip -r`)
 * — this project's build tooling (scripts/build.js,
 * scripts/generate-manifest.js) is plain cross-platform Node throughout,
 * and a bare `zip` CLI call would silently fail on a Windows dev machine
 * without Git Bash/WSL. Uses adm-zip (a direct devDependency — already
 * present transitively via web-ext, but declared directly here rather
 * than relying on that undeclared transitive path) so this works
 * identically on Windows, macOS, and Linux.
 *
 * Reads the version to embed in the output filename from package.json
 * (matches package:firefox's own artifact naming via web-ext, e.g.
 * tab_session_saver-0.1.0.zip) rather than from dist/<target>/manifest.json,
 * since package.json is this repo's single source of truth for version —
 * manifest.base.json's own "version" field is expected to be kept in sync
 * with it (see manifest.base.json), not treated as a second source.
 */

import AdmZip from 'adm-zip';
import { existsSync, mkdirSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { createRequire } from 'module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const ARTIFACTS_DIR = path.join(ROOT, 'web-ext-artifacts');

const ZIPPABLE_TARGETS = ['chrome', 'opera'];

function readPackageVersion() {
  const require = createRequire(import.meta.url);
  const pkg = require(path.join(ROOT, 'package.json'));
  return pkg.version;
}

/**
 * Matches web-ext build's own artifact-naming convention (underscored,
 * lowercased package name + version) so all three targets' zips sit
 * together in web-ext-artifacts/ with a consistent naming pattern —
 * e.g. tab_session_saver-0.1.0.zip (Firefox, via web-ext) alongside
 * tab_session_saver-chrome-0.1.0.zip / tab_session_saver-opera-0.1.0.zip
 * (this script).
 */
function artifactFileName(target, version) {
  return `tab_session_saver-${target}-${version}.zip`;
}

function packageOne(target) {
  const sourceDir = path.join(DIST, target);
  if (!existsSync(sourceDir)) {
    throw new Error(
      `package-zip: ${path.relative(ROOT, sourceDir)} does not exist. Run "npm run build:${target}" (or "npm run build") first.`
    );
  }

  const manifestPath = path.join(sourceDir, 'manifest.json');
  if (!existsSync(manifestPath)) {
    throw new Error(
      `package-zip: ${path.relative(ROOT, manifestPath)} is missing — ${path.relative(ROOT, sourceDir)} doesn't look like a complete build. Run "npm run build:${target}" first.`
    );
  }

  if (!existsSync(ARTIFACTS_DIR)) {
    mkdirSync(ARTIFACTS_DIR, { recursive: true });
  }

  const version = readPackageVersion();
  const outFileName = artifactFileName(target, version);
  const outPath = path.join(ARTIFACTS_DIR, outFileName);

  const zip = new AdmZip();
  // addLocalFolder with an empty zipPath places the CONTENTS of sourceDir
  // at the zip's root (manifest.json etc. directly inside the archive) —
  // both Chrome Web Store and Opera Addons expect the manifest at the
  // zip's top level, not nested inside a "chrome/" folder within it.
  zip.addLocalFolder(sourceDir, '');
  zip.writeZip(outPath);

  const entryCount = zip.getEntries().length;
  console.log(`[package:${target}] wrote ${path.relative(ROOT, outPath)} (${entryCount} files)`);
}

function main() {
  const target = process.argv[2];

  if (!target || !ZIPPABLE_TARGETS.includes(target)) {
    console.error(
      `Usage: node scripts/package-zip.js <target>\nExpected target to be one of: ${ZIPPABLE_TARGETS.join(', ')}`
    );
    process.exit(1);
  }

  try {
    packageOne(target);
  } catch (err) {
    console.error(`[package:${target}] failed: ${err.message}`);
    process.exit(1);
  }
}

main();
