#!/usr/bin/env node
/**
 * Build script for Tab Session Saver.
 *
 * Usage:
 *   node scripts/build.js              -> builds all targets (chrome, opera, firefox)
 *   node scripts/build.js chrome       -> builds a single target
 *   node scripts/build.js --watch      -> builds all targets, then watches src/ for changes
 *
 * What it does per target:
 *   1. Writes dist/<target>/manifest.json via scripts/generate-manifest.js
 *      (merges manifest.base.json with manifest.overrides/<target>.json).
 *      That logic is NOT duplicated here — see generate-manifest.js for why,
 *      and run that script directly when you only need to touch manifests.
 *   2. Bundles background/popup entry points with esbuild into dist/<target>/.
 *   3. Copies static assets (popup HTML/CSS, icons) into dist/<target>/.
 */

import { build as esbuildBuild, context as esbuildContext } from 'esbuild';
import { mkdirSync, cpSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { writeManifest, ALL_TARGETS } from './generate-manifest.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const DIST = path.join(ROOT, 'dist');

function parseArgs(argv) {
  const args = argv.slice(2);
  const watch = args.includes('--watch');
  const target = args.find((a) => !a.startsWith('--'));
  return {
    watch,
    targets: target ? [target] : ALL_TARGETS,
  };
}

function copyStaticAssets(target) {
  const outDir = path.join(DIST, target);

  const popupSrc = path.join(SRC, 'popup');
  const popupDest = path.join(outDir, 'popup');
  if (existsSync(popupSrc)) {
    mkdirSync(popupDest, { recursive: true });
    cpSync(popupSrc, popupDest, {
      recursive: true,
      // Skip .js files here; esbuild handles those separately below.
      filter: (src) => !src.endsWith('.js'),
    });
  }

  const iconsSrc = path.join(ROOT, 'icons');
  const iconsDest = path.join(outDir, 'icons');
  if (existsSync(iconsSrc)) {
    mkdirSync(iconsDest, { recursive: true });
    cpSync(iconsSrc, iconsDest, { recursive: true });
  }

  console.log(`[build:${target}] copied static assets`);
}

function esbuildOptionsFor(target) {
  const outDir = path.join(DIST, target);

  return {
    entryPoints: {
      'background/background': path.join(SRC, 'background', 'background.js'),
      'popup/popup': path.join(SRC, 'popup', 'popup.js'),
    },
    entryNames: '[dir]/[name]',
    outdir: outDir,
    bundle: true,
    format: 'esm',
    target: target === 'firefox' ? ['firefox109'] : ['chrome100', 'edge100'],
    sourcemap: true,
    logLevel: 'info',
    define: {
      __BROWSER_TARGET__: JSON.stringify(target),
    },
  };
}

async function buildOne(target, watch) {
  console.log(`\n[build:${target}] starting...`);

  // Manifest generation is a separate, dependency-free, near-instant step —
  // see scripts/generate-manifest.js. Any failure here (bad JSON, missing
  // override) surfaces immediately and stops this target, same as before,
  // rather than proceeding to bundle JS for a target with no manifest.
  writeManifest(target);
  copyStaticAssets(target);

  const options = esbuildOptionsFor(target);

  if (watch) {
    const ctx = await esbuildContext(options);
    await ctx.watch();
    console.log(`[build:${target}] watching for changes...`);
    return ctx;
  }

  await esbuildBuild(options);
  console.log(`[build:${target}] done -> dist/${target}`);
  return null;
}

async function main() {
  const { watch, targets } = parseArgs(process.argv);

  for (const target of targets) {
    if (!ALL_TARGETS.includes(target)) {
      console.error(`Unknown build target "${target}". Expected one of: ${ALL_TARGETS.join(', ')}`);
      process.exit(1);
    }
  }

  if (!existsSync(DIST)) {
    mkdirSync(DIST, { recursive: true });
  }

  const contexts = [];
  for (const target of targets) {
    const ctx = await buildOne(target, watch);
    if (ctx) contexts.push(ctx);
  }

  if (watch) {
    console.log('\n[build] watch mode active. Press Ctrl+C to stop.');
    process.on('SIGINT', async () => {
      for (const ctx of contexts) await ctx.dispose();
      process.exit(0);
    });
  }
}

main().catch((err) => {
  console.error('[build] failed:', err);
  process.exit(1);
});
