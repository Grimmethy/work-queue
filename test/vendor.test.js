'use strict';

// The pinned copy a host keeps: scripts/vendor.js, run for real into a scratch folder.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { vendor, DIST } = require('../scripts/vendor.js');

const ROOT = path.resolve(__dirname, '..');
const VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
const NAMES = ['LICENSE', 'list-paging.js', 'list-renderer.js', 'list-view.css', 'list-view.js', 'queue-filter.js', 'row-model.js'];

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wq-vendor-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// The script runs from a scratch folder, so even a broken one cannot write relative paths into this repository.
const run = (args, cwd = os.tmpdir()) =>
  spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'vendor.js'), ...args], { cwd, encoding: 'utf8' });
const read = (file) => fs.readFileSync(file, 'utf8');

test('the VERSION file and package.json name the same version', () => {
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
  assert.strictEqual(require('../package.json').version, VERSION);
});

test('the dist files are every source file of the module and the licence', () => {
  const sources = fs.readdirSync(path.join(ROOT, 'src')).map((name) => 'src/' + name);
  assert.deepStrictEqual([...DIST].sort(), [...sources, 'LICENSE'].sort());
});

test('the script copies the dist files into a new folder and writes VERSION', (t) => {
  const target = path.join(scratch(t), 'host', 'work-queue');
  const result = run([target]);
  assert.strictEqual(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp('copied work-queue ' + VERSION.replaceAll('.', '\\.')));
  assert.deepStrictEqual(fs.readdirSync(target).sort(), ['VERSION', ...NAMES].sort());
  assert.strictEqual(read(path.join(target, 'VERSION')), VERSION + '\n');
  for (const file of DIST) assert.strictEqual(read(path.join(target, path.basename(file))), read(path.join(ROOT, file)), file);
});

test('the copy works on its own: its list view loads the other copied files and draws', async (t) => {
  const target = scratch(t);
  vendor(target);
  const { createListView } = require(path.join(target, 'list-view.js'));
  const root = { innerHTML: '', addEventListener() {} };
  const rows = [{ id: 'a', kind: 'feature', parent: null, number: '1', depth: 0, severity: null, chip: null, name: 'Alpha' }];
  await createListView({ root }, {
    fetchPage: () => ({ rows, counts: { all: 1 } }),
    fetchCounts: () => ({ all: 1 }),
    reorderFeatures() {},
    rowActions: () => [],
    openRow() {},
  }).render();
  assert.match(root.innerHTML, /data-id="a"/);
});

test('an update replaces an older copy and leaves the host\'s own files alone', (t) => {
  const target = scratch(t);
  fs.writeFileSync(path.join(target, 'VERSION'), '0.0.1\n');
  fs.writeFileSync(path.join(target, 'list-view.js'), 'old');
  fs.writeFileSync(path.join(target, 'adapter.js'), 'the host own');
  assert.strictEqual(run([target]).status, 0);
  assert.strictEqual(read(path.join(target, 'VERSION')), VERSION + '\n');
  assert.strictEqual(read(path.join(target, 'list-view.js')), read(path.join(ROOT, 'src', 'list-view.js')));
  assert.strictEqual(read(path.join(target, 'adapter.js')), 'the host own');
});

test('a copy that stops half way names the file and leaves VERSION saying it is incomplete', (t) => {
  const target = scratch(t);
  fs.writeFileSync(path.join(target, 'VERSION'), '0.0.1\n');
  fs.mkdirSync(path.join(target, 'list-view.css')); // cannot be written as a file
  const result = run([target]);
  assert.strictEqual(result.status, 1);
  assert.match(result.stderr, /copy failed: .*list-view\.css/);
  assert.strictEqual(read(path.join(target, 'VERSION')), VERSION + ' (copy incomplete)\n');
});

// A checkout of the module as far as the script reads it, to be broken on purpose.
function fakeCheckout(dir, version) {
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  for (const file of DIST) fs.writeFileSync(path.join(dir, file), file);
  fs.writeFileSync(path.join(dir, 'VERSION'), version);
}

test('a missing dist file or a bad version leaves the target untouched', (t) => {
  const dir = scratch(t);
  const target = path.join(dir, 'target');
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, 'VERSION'), '0.0.1\n');

  const missing = path.join(dir, 'missing');
  fakeCheckout(missing, '2.0.0\n');
  fs.rmSync(path.join(missing, 'LICENSE'));
  assert.throws(() => vendor(target, missing), /LICENSE/);

  const bad = path.join(dir, 'bad');
  fakeCheckout(bad, 'next\n');
  assert.throws(() => vendor(target, bad), /VERSION does not hold a version/);

  assert.deepStrictEqual(fs.readdirSync(target), ['VERSION']);
  assert.strictEqual(read(path.join(target, 'VERSION')), '0.0.1\n');
});

test('without one target folder the script says how to use it, and writes nothing', (t) => {
  const cwd = scratch(t);
  for (const args of [[], [''], ['a', 'b']]) {
    const result = run(args, cwd);
    assert.strictEqual(result.status, 2);
    assert.match(result.stderr, /usage: node scripts\/vendor\.js <target folder>/);
  }
  assert.deepStrictEqual(fs.readdirSync(cwd), []);
});
