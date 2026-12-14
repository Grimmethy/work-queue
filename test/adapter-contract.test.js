'use strict';

// The host adapter contract: a stub host drives the module end to end, through the classic scripts as a page loads them.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { createListView, ADAPTER_CALLS } = require('../src/list-view.js');
const { countsOf, mergeFeatureOrder } = require('../src/list-paging.js');

const ROOT = path.resolve(__dirname, '..');
const SCRIPTS = ['row-model.js', 'list-renderer.js', 'list-paging.js', 'list-view.js'];
const CALLS = ['fetchPage', 'fetchCounts', 'reorderFeatures', 'rowActions', 'openRow'];

const settle = () => new Promise((resolve) => setImmediate(resolve));

function stubRoot() {
  return { innerHTML: '', listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; } };
}

// A tap on an element inside row `id`, as the browser would hand it to the root.
function tapIn(root, id, attrs) {
  const row = { getAttribute: (n) => (n === 'data-id' ? id : null), parentNode: root };
  const target = attrs ? { getAttribute: (n) => (n in attrs ? attrs[n] : null), parentNode: row } : row;
  root.listeners.click({ target });
}

function tap(root, attrs) {
  root.listeners.click({ target: { getAttribute: (n) => (n in attrs ? attrs[n] : null), parentNode: root } });
}

// Runs the browser scripts in a context that has no window, document, storage or network: only what they define.
function loadAsPage() {
  const context = vm.createContext({});
  for (const file of SCRIPTS) vm.runInContext(fs.readFileSync(path.join(ROOT, 'src', file), 'utf8'), context);
  return context;
}

// A host: an order file, a saved feature ranking and its own buttons.
function createHost(page) {
  const host = {
    ranking: ['feature-a', 'feature-b', 'feature-c'],
    file: [
      { id: 'feature-a', kind: 'feature', name: 'Alpha', number: 1 },
      { id: 'task-1', kind: 'task', parent: 'feature-a', name: 'First task' },
      { id: 'feature-b', kind: 'feature', name: 'Beta', number: 2 },
      { id: 'fix-1', kind: 'fix', name: 'Fix one', severity: 'red', number: 3 },
      { id: 'feature-c', kind: 'feature', name: 'Gamma', number: 4 },
    ],
    opened: [],
    archived: [],
    requests: [],
  };
  const rows = () => page.WorkQueueRows.buildRows({ rows: host.file, order: host.ranking }).rows;
  host.adapter = {
    fetchPage(filter, offset, limit) {
      host.requests.push([filter, offset, limit]);
      const all = rows();
      return Promise.resolve({
        rows: Array.from(all).filter((r) => !filter || r.severity === filter).slice(offset, offset + limit),
        counts: page.WorkQueueListPaging.countsOf(all),
      });
    },
    fetchCounts: () => Promise.resolve(page.WorkQueueListPaging.countsOf(rows())),
    reorderFeatures(order) {
      host.ranking = Array.from(page.WorkQueueListPaging.mergeFeatureOrder(host.ranking, order));
      return Promise.resolve();
    },
    rowActions: (row) => (row.kind === 'fix'
      ? [{ label: 'Archive', run: (r) => { host.archived.push(r.id); host.file = host.file.filter((f) => f.id !== r.id); return Promise.resolve(); } }]
      : []),
    openRow: (row) => { host.opened.push(row.id); },
  };
  return host;
}

const shownIds = (root) => [...root.innerHTML.matchAll(/data-id="([^"]+)"/g)].map((m) => m[1]);

test('a stub adapter drives the module end to end, with no page globals', async () => {
  const page = loadAsPage();
  const host = createHost(page);
  const root = stubRoot();
  const view = page.ListView.createListView({ root, pageLimit: 3 }, host.adapter);

  await view.render();
  assert.deepStrictEqual(host.requests, [[null, 0, 3]]);
  assert.deepStrictEqual(shownIds(root), ['feature-a', 'feature-b']); // task-1 is under its closed feature
  assert.match(root.innerHTML, /All <span class="count">5</);
  assert.match(root.innerHTML, /Critical <span class="count">1</);
  assert.match(root.innerHTML, /Showing first 3 of 5/);

  tapIn(root, 'feature-a', { 'data-action': 'toggle' });
  assert.deepStrictEqual(shownIds(root), ['feature-a', 'task-1', 'feature-b']);
  tapIn(root, 'feature-a'); // the row itself, outside its buttons
  assert.deepStrictEqual(shownIds(root), ['feature-a', 'feature-b']);

  tapIn(root, 'feature-a', { 'data-action': 'open' });
  tapIn(root, 'feature-b');
  await settle();
  assert.deepStrictEqual(host.opened, ['feature-a', 'feature-b']);

  tap(root, { 'data-action': 'show-more' });
  await settle();
  assert.deepStrictEqual(shownIds(root), ['feature-a', 'feature-b', 'fix-1', 'feature-c']);
  assert.match(root.innerHTML, /class="row-action" data-action="row-action" data-index="0">Archive</);

  tap(root, { 'data-action': 'sort' });
  await view.drop('feature-b', 'feature-a');
  assert.deepStrictEqual(host.ranking, ['feature-b', 'feature-a', 'feature-c']);

  tapIn(root, 'fix-1', { 'data-action': 'row-action', 'data-index': '0' });
  await settle();
  assert.deepStrictEqual(host.archived, ['fix-1']);
  assert.deepStrictEqual(host.opened, ['feature-a', 'feature-b']); // a button does not also open the row

  tap(root, { 'data-severity': 'red' });
  await settle();
  assert.deepStrictEqual(shownIds(root), []);
  assert.match(root.innerHTML, /Critical <span class="count">0</);
  await view.render();
  assert.deepStrictEqual(host.requests.at(-1), ['red', 0, 3], 'render() reads the filter on screen again');
});

test('the contract is these five functions', () => {
  assert.deepStrictEqual(ADAPTER_CALLS, CALLS);
});

for (const name of CALLS) {
  test('a host adapter without ' + name + ' is told so by name, and the list stays empty', () => {
    const host = createHost(loadAsPage());
    const calls = [];
    const adapter = {};
    for (const other of CALLS) if (other !== name) adapter[other] = (...args) => { calls.push(other); return host.adapter[other](...args); };
    const root = stubRoot();
    assert.throws(() => createListView({ root }, adapter), { message: 'The work queue cannot start: the host adapter is missing ' + name + '.' });
    assert.match(root.innerHTML, new RegExp('role="alert">The work queue cannot start: the host adapter is missing ' + name + '\\.'));
    assert.doesNotMatch(root.innerHTML, /data-id=/);
    assert.deepStrictEqual(calls, []);
    assert.deepStrictEqual(Object.keys(root.listeners), []);
  });
}

test('every missing function is named at once, and no adapter at all names all five', () => {
  assert.throws(() => createListView({ root: stubRoot() }, { fetchPage() {}, rowActions() {}, openRow: 'x' }),
    /missing fetchCounts, reorderFeatures, openRow\.$/);
  assert.throws(() => createListView({ root: stubRoot() }), /missing fetchPage, fetchCounts, reorderFeatures, rowActions, openRow\.$/);
});

const PLAIN = [
  { id: 'f1', kind: 'feature', parent: null, number: '1', depth: 0, severity: null, chip: null, name: 'One', hasChildren: false },
  { id: 'f2', kind: 'feature', parent: null, number: '2', depth: 0, severity: null, chip: null, name: 'Two', hasChildren: false },
];

function plainAdapter(extra) {
  return Object.assign({
    fetchCounts: () => countsOf(PLAIN),
    fetchPage: () => ({ rows: PLAIN, counts: countsOf(PLAIN) }),
    reorderFeatures: () => {},
    rowActions: () => [],
    openRow: () => {},
  }, extra);
}

async function shown(extra) {
  const root = stubRoot();
  const view = createListView({ root }, plainAdapter(extra));
  await view.render();
  return { root, view };
}

test('every name is a button that opens its row, and only a parent has the open and close button', async () => {
  const rows = [
    { ...PLAIN[0], hasChildren: true, collapsed: true, name: '' },
    PLAIN[1],
  ];
  const { root } = await shown({ fetchPage: () => ({ rows, counts: countsOf(rows) }) });
  const html = (id) => root.innerHTML.match(new RegExp('data-id="' + id + '".*?</div>'))[0];
  assert.match(html('f1'), /<button type="button" class="row-name" data-action="open">Open<\/button>/);
  assert.match(html('f1'), /data-action="toggle" aria-label="Show items"/);
  assert.match(html('f2'), /<button type="button" class="row-name" data-action="open">Two<\/button>/);
  assert.doesNotMatch(html('f2'), /data-action="toggle"/);
  tapIn(root, 'f1', { 'data-action': 'toggle' });
  assert.match(html('f1'), /data-action="toggle" aria-label="Hide items"/);
});

test('a row that fails to open loses its message when it opens on the next tap', async () => {
  let works = false;
  const { root } = await shown({ openRow: () => (works ? undefined : Promise.reject(new Error('no'))) });
  tapIn(root, 'f1', { 'data-action': 'open' });
  await settle();
  assert.match(root.innerHTML, /Could not open this row\./);
  works = true;
  tapIn(root, 'f1', { 'data-action': 'open' });
  await settle();
  assert.doesNotMatch(root.innerHTML, /Could not open/);
});

for (const [how, run] of [
  ['rejects', () => Promise.reject(new Error('no'))],
  ['throws', () => { throw new Error('no'); }],
]) {
  test('an action that ' + how + ' says so on its row, and tapping again runs it again', async () => {
    let tries = 0;
    let works = false;
    const { root } = await shown({
      rowActions: (row) => (row.id === 'f2' ? [{ label: 'Requeue', run: () => { tries++; return works ? undefined : run(); } }] : []),
    });
    tapIn(root, 'f2', { 'data-action': 'row-action', 'data-index': '0' });
    await settle();
    assert.match(root.innerHTML, /data-id="f2"(?:(?!data-id=).)*role="alert">Requeue failed\./);
    assert.doesNotMatch(root.innerHTML, /disabled/);
    works = true;
    tapIn(root, 'f2', { 'data-action': 'row-action', 'data-index': '0' });
    await settle();
    assert.strictEqual(tries, 2);
    assert.doesNotMatch(root.innerHTML, /failed/);
  });

  test('an openRow that ' + how + ' says so on its row', async () => {
    const { root } = await shown({ openRow: run });
    tapIn(root, 'f1', { 'data-action': 'open' });
    await settle();
    assert.match(root.innerHTML, /data-id="f1"(?:(?!data-id=).)*role="alert">Could not open this row\./);
    assert.deepStrictEqual(shownIds(root), ['f1', 'f2']);
  });
}

test('a button is disabled while its action runs, so a second tap does not run it twice', async () => {
  let runs = 0;
  let finish;
  const { root } = await shown({
    rowActions: () => [{ label: 'Archive', run: () => { runs++; return new Promise((resolve) => { finish = resolve; }); } }],
  });
  tapIn(root, 'f1', { 'data-action': 'row-action', 'data-index': '0' });
  tapIn(root, 'f1', { 'data-action': 'row-action', 'data-index': '0' });
  assert.strictEqual(runs, 1);
  assert.match(root.innerHTML, /data-index="0" disabled aria-busy="true">Archive/);
  finish();
  await settle();
  assert.doesNotMatch(root.innerHTML, /disabled/);
});

for (const [how, rowActions] of [
  ['throws', () => { throw new Error('no'); }],
  ['returns a promise', () => Promise.resolve([])],
  ['returns a button without run', () => [{ label: 'Broken' }, { label: 'Fine', run() {} }]],
]) {
  test('a rowActions that ' + how + ' keeps the rows and says buttons are unavailable', async () => {
    const { root } = await shown({ rowActions });
    assert.deepStrictEqual(shownIds(root), ['f1', 'f2']);
    assert.match(root.innerHTML, /Some buttons are unavailable\./);
    assert.doesNotMatch(root.innerHTML, />Broken</);
    assert.strictEqual(root.innerHTML.includes('>Fine<'), how === 'returns a button without run');
  });
}

test('host text in names and button labels is escaped', async () => {
  const rows = [{ ...PLAIN[0], name: '<img src=x>' }];
  const { root } = await shown({
    fetchPage: () => ({ rows, counts: countsOf(rows) }),
    rowActions: () => [{ label: '<b>"go"</b>', run() {} }],
  });
  assert.doesNotMatch(root.innerHTML, /<img|<b>/);
  assert.match(root.innerHTML, /&lt;img src=x&gt;/);
  assert.match(root.innerHTML, /&lt;b&gt;&quot;go&quot;&lt;\/b&gt;/);
});

for (const [what, reply] of [
  ['a bare list', PLAIN],
  ['no rows', { counts: { all: 2 } }],
  ['rows that are not a list', { rows: 'f1', counts: { all: 2 } }],
  ['no counts', { rows: PLAIN }],
  ['a count that is text', { rows: PLAIN, counts: { all: 2, red: '<b>' } }],
  ['a negative total', { rows: PLAIN, counts: { all: -1 } }],
]) {
  test('a fetchPage reply with ' + what + ' is a failed fetch', async () => {
    const { root } = await shown({ fetchPage: () => reply });
    assert.match(root.innerHTML, /Could not load the list\./);
    assert.deepStrictEqual(shownIds(root), []);
    assert.doesNotMatch(root.innerHTML, /<b>/);
  });
}

test('an unusable fetchCounts reply is a failed fetch', async () => {
  const { root } = await shown({ fetchCounts: () => ({ total: 2 }) });
  assert.match(root.innerHTML, /Could not load the list\./);
});

test('the total follows the counts of the latest page', async () => {
  let all = 4;
  const root = stubRoot();
  const view = createListView({ root, pageLimit: 2 }, plainAdapter({
    fetchCounts: () => ({ all: 9 }),
    fetchPage: () => ({ rows: PLAIN, counts: { all } }),
  }));
  await view.render();
  assert.match(root.innerHTML, /Showing first 2 of 4/);
  all = 7;
  tap(root, { 'data-action': 'show-more' });
  await settle();
  assert.match(root.innerHTML, /Showing first 4 of 7/);
});

test('a drop to the end is refused while some rows are not loaded', async () => {
  let saved = 0;
  const root = stubRoot();
  const view = createListView({ root, pageLimit: 2 }, plainAdapter({
    fetchPage: () => ({ rows: PLAIN, counts: { all: 5 } }),
    reorderFeatures: () => { saved++; },
  }));
  await view.render();
  assert.strictEqual(view.drop('f1', null), false);
  assert.strictEqual(saved, 0);
});

test('merging an order keeps the places of the features that were not sent', () => {
  assert.deepStrictEqual(mergeFeatureOrder(['a', 'b', 'c', 'd'], ['c', 'a']), ['c', 'b', 'a', 'd']);
  assert.deepStrictEqual(mergeFeatureOrder(['a', 'b'], ['x', 'b', 'b', 'a']), ['b', 'a']);
  assert.deepStrictEqual(mergeFeatureOrder(['a', 'b'], undefined), ['a', 'b']);
});

test('countsOf counts every row and each colour', () => {
  assert.deepStrictEqual(countsOf([{ severity: 'red' }, { severity: 'muted' }, { severity: null }, { severity: 'red' }]),
    { all: 4, red: 2, orange: 0, yellow: 0, muted: 1 });
  assert.deepStrictEqual(countsOf(undefined), { all: 0, red: 0, orange: 0, yellow: 0, muted: 0 });
});

test('the README lists every adapter function with its types, and both mounts', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const contract = readme.split('## Host adapter contract')[1].split('\n## ')[0];
  for (const signature of ['fetchPage(filter, offset, limit)', 'fetchCounts()', 'reorderFeatures(order)', 'rowActions(row)', 'openRow(row)']) {
    const line = contract.split('\n').find((l) => l.startsWith('| `' + signature + '`'));
    assert.ok(line, 'no table row for ' + signature);
    assert.strictEqual(line.split('|').length, 5, 'the row for ' + signature + ' names what it takes and returns');
  }
  for (const type of ['Row', 'Counts', 'Action']) assert.match(contract, new RegExp('- `' + type + '`: `\\{ '));
  assert.match(readme, /### The agent-manager dashboard: a core script on a page of the Queue group/);
  assert.match(readme, /### Feature Forge: a script on its page/);
});
