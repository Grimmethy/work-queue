#!/usr/bin/env node
'use strict';

// Makes or updates a host's pinned copy of the module: `node scripts/vendor.js <target folder>`.
// Copies the dist files of this checkout into the folder, flat, and writes the released version into its VERSION file.
// No download and no build step. A host updates its copy only by running this from a checkout of the release it wants.
// Exit codes: 0 copied, 1 the copy failed (the message names the file), 2 no target folder given.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DIST = [
  'src/row-model.js',
  'src/list-renderer.js',
  'src/list-paging.js',
  'src/queue-filter.js',
  'src/list-view.js',
  'src/list-view.css',
  'LICENSE',
];
const VERSION_FILE = 'VERSION';

// Returns {version, files}. Everything is read before the target is touched. While files are being written the
// target's VERSION says the copy is incomplete, so a copy that stopped half way never passes for a release.
function vendor(target, root = ROOT) {
  const version = fs.readFileSync(path.join(root, VERSION_FILE), 'utf8').trim();
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(VERSION_FILE + ' does not hold a version like 1.2.3');
  const files = DIST.map((file) => ({ name: path.basename(file), data: fs.readFileSync(path.join(root, file)) }));
  fs.mkdirSync(target, { recursive: true });
  const stamp = path.join(target, VERSION_FILE);
  fs.writeFileSync(stamp, version + ' (copy incomplete)\n');
  for (const file of files) fs.writeFileSync(path.join(target, file.name), file.data);
  fs.writeFileSync(stamp, version + '\n');
  return { version, files: files.map((file) => file.name) };
}

function main(args) {
  if (args.length !== 1 || !args[0]) {
    console.error('usage: node scripts/vendor.js <target folder>');
    return 2;
  }
  try {
    const done = vendor(path.resolve(args[0]));
    console.log('copied work-queue ' + done.version + ' (' + done.files.join(', ') + ') to ' + args[0]);
    return 0;
  } catch (err) {
    console.error('copy failed: ' + err.message);
    return 1;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { vendor, DIST };
