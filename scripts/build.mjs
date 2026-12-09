#!/usr/bin/env node
/**
 * Zero-dependency build script for dsh-gemini-web.
 *
 * Emits clean ESM `.js` modules from `src/*.mjs` into `dist/` (rewriting
 * local `.mjs` specifiers to `.js`), verifies JS syntax with `node --check`,
 * and validates the browser client bundle header.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SRC_DIR = join(ROOT, 'src');
const DIST_DIR = join(ROOT, 'dist');

mkdirSync(DIST_DIR, { recursive: true });

const files = readdirSync(SRC_DIR).filter((f) => f.endsWith('.mjs')).sort();
if (files.length === 0) {
  console.error('No src/*.mjs files found');
  process.exit(1);
}

for (const file of files) {
  const srcPath = join(SRC_DIR, file);
  const outName = file.replace(/\.mjs$/, '.js');
  const outPath = join(DIST_DIR, outName);
  let code = readFileSync(srcPath, 'utf8');

  // Rewrite relative `.mjs` import specifiers to `.js` for emitted dist modules.
  code = code.replace(/(from\s+['"]\.\/[^'"]+)\.mjs(['"])/g, '$1.js$2');

  if (outName === 'client.js' && !code.includes('window.__ModuleLoader__.load({')) {
    throw new Error('dist/client.js must register with window.__ModuleLoader__.load(...)');
  }

  writeFileSync(outPath, code, 'utf8');
  execFileSync(process.execPath, ['--check', outPath], { stdio: 'inherit' });
}

console.log(`Built ${files.length} files into dist/`);
