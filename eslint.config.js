// eslint.config.js
//
// ESLint v9 flat config for Tab Session Saver.
//
// Layout:
//   - Base JS rules (eslint:recommended equivalent) applied everywhere.
//   - src/background/**  -> MV3 service worker + webextension globals.
//   - src/popup/**       -> real page context (browser) + webextension globals.
//   - src/lib/**         -> pure helper modules; browser + webextension globals
//                           since some are still called with a `browser`-shaped
//                           param, but no DOM assumptions baked in beyond that.
//   - scripts/**         -> Node.js build tooling (esbuild-based build script).
//   - tests/**           -> vitest globals on top of Node, since tests run
//                           under Node via vitest, not in a real browser.
//
// Kept intentionally lightweight: no stylistic/formatting rules (that's a
// prettier/editorconfig concern, not lint's job), just correctness rules that
// catch real bugs (unused vars, undefined globals, etc.).

import js from '@eslint/js';
import globals from 'globals';

const vitestGlobals = {
  describe: 'readonly',
  it: 'readonly',
  test: 'readonly',
  expect: 'readonly',
  vi: 'readonly',
  beforeEach: 'readonly',
  afterEach: 'readonly',
  beforeAll: 'readonly',
  afterAll: 'readonly',
};

export default [
  // Ignore build output and dependencies outright.
  {
    ignores: ['dist/**', 'node_modules/**', 'web-ext-artifacts/**'],
  },

  js.configs.recommended,

  // Shared defaults for all JS in the project.
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
      'no-console': 'off',
    },
  },

  // Extension source: background, popup, and shared lib modules all run in
  // a browser-extension context (Chrome/Opera/Firefox via webextension-polyfill).
  {
    files: ['src/**/*.js'],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.webextensions,
        ...globals.serviceworker,
      },
    },
  },

  // Build tooling runs under plain Node.js.
  {
    files: ['scripts/**/*.js'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },

  // Tests run under Node via vitest, with vitest's injected test globals.
  {
    files: ['tests/**/*.js'],
    languageOptions: {
      globals: {
        ...globals.node,
        ...vitestGlobals,
      },
    },
  },
];
