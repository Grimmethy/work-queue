'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { createListView } = require('../src/list-view.js');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'src', 'list-view.js'), 'utf8');

const ROWS = [
  { id: 'f1', kind: 'feature', parent: null, number: '1', depth: 0, severity: 'none', chip: null, reason: '', collapsed: false },
  { id: 't1', kind: 'task', parent: 'f1', number: '1.1', depth: 1, severity: null, chip: null, reason: '', collapsed: false },
  { id: 'f2', kind: 'feature', parent: null, number: '2', depth: 0, severity: 'none', chip: null, reason: '', collapsed: false },
  { id: 'f3', kind: 'feature', parent: null, number: '3', depth: 0, severity: 'none', chip: null, reason: '', collapsed: false },
];

function stubRoot() {
  return {
    innerHTML: '',
    listeners: {},
    addEventListener(type, fn) { this.listeners[type] = fn; },
  };
}

function stubAdapter(rows) {
  const calls = { postOrder: [] };
  return {
    calls,
    fetchIndex: async () => rows,
    fetchPage: async (offset, limit, severity) =>
      rows.filter((r) => !severity || r.severity === severity).slice(offset, offset + limit),
    postOrder: (ids) => { calls.postOrder.push(ids.slice()); return Promise.resolve(); },
  };
}

// Lets every pending promise callback run.
const settle = () => new Promise((resolve) => setImmediate(resolve));

function el(attrs, parentNode) {
  return { getAttribute: (n) => (n in attrs ? attrs[n] : null), parentNode };
}

function tap(root, attrs) {
  root.listeners.click({ target: el(attrs, root) });
}

test('a feature drop calls postOrder with the new feature order', async () => {
  const adapter = stubAdapter(ROWS);
  const view = createListView({ root: stubRoot(), pageLimit: 50 }, adapter);
  await view.render();
  await view.drop('f1', 'f3');
  assert.strictEqual(adapter.calls.postOrder.length, 1);
  assert.deepStrictEqual(adapter.calls.postOrder[0], ['f2', 'f1', 'f3']);
});

test('a task drop does not call postOrder', async () => {
  const adapter = stubAdapter(ROWS);
  const view = createListView({ root: stubRoot(), pageLimit: 50 }, adapter);
  await view.render();
  const result = await view.drop('t1', 'f2');
  assert.strictEqual(result, false);
  assert.strictEqual(adapter.calls.postOrder.length, 0);
});

test('only feature rows get a drag handle, and only in Sort mode', async () => {
  const root = stubRoot();
  const view = createListView({ root, pageLimit: 50 }, stubAdapter(ROWS));
  await view.render();
  assert.strictEqual(root.innerHTML.split('data-drag-handle').length - 1, 0);
  tap(root, { 'data-action': 'sort' });
  assert.strictEqual(root.innerHTML.split('data-drag-handle').length - 1, 3);
  const taskRow = root.innerHTML.match(/<div class="row[^"]*" data-id="t1".*?<\/div>/)[0];
  assert.doesNotMatch(taskRow, /data-drag-handle/);
});

test('a failed fetch shows an inline error with Retry and keeps the previous rows', async () => {
  const root = stubRoot();
  const adapter = stubAdapter(ROWS);
  const view = createListView({ root, pageLimit: 50 }, adapter);
  await view.render();
  adapter.fetchIndex = async () => { throw new Error('boom'); };
  await view.render();
  assert.match(root.innerHTML, /class="retry"/);
  assert.match(root.innerHTML, /data-id="f1"/);
});

test('tapping a parent row shows its child, then hides it on the next tap', async () => {
  const parentRows = [
    { id: 'f1', kind: 'feature', parent: null, number: '1', depth: 0, severity: null, chip: null, reason: '', collapsed: true, hasChildren: true },
    { id: 't1', kind: 'task', parent: 'f1', number: '1.1', depth: 1, severity: null, chip: null, reason: '', collapsed: false, hasChildren: false },
  ];
  const root = stubRoot();
  const view = createListView({ root, pageLimit: 50 }, stubAdapter(parentRows));
  await view.render();
  assert.doesNotMatch(root.innerHTML, /data-id="t1"/);
  const target = { getAttribute: (n) => (n === 'data-id' ? 'f1' : null), parentNode: root };
  root.listeners.click({ target });
  assert.match(root.innerHTML, /data-id="t1"/);
  root.listeners.click({ target });
  assert.doesNotMatch(root.innerHTML, /data-id="t1"/);
});

test('a touch drop releases over the feature row under the pointer, not the handle it started on', async () => {
  const adapter = stubAdapter(ROWS);
  const root = stubRoot();
  const view = createListView({ root, pageLimit: 50 }, adapter);
  await view.render();
  const f1 = { getAttribute: (n) => (n === 'data-id' ? 'f1' : null), parentNode: root };
  const f3 = { getAttribute: (n) => (n === 'data-id' ? 'f3' : null), parentNode: root };
  const handle = { getAttribute: (n) => (n === 'data-drag-handle' ? '1' : null), parentNode: f1 };
  root.ownerDocument = { elementFromPoint: (x, y) => (x === 120 && y === 300 ? f3 : null) };
  root.listeners.pointerdown({ target: handle });
  root.listeners.pointerup({ target: handle, clientX: 120, clientY: 300 });
  assert.strictEqual(adapter.calls.postOrder.length, 1);
  assert.deepStrictEqual(adapter.calls.postOrder[0], ['f2', 'f1', 'f3']);
});

test('a touch drop released over a task row does not call postOrder', async () => {
  const adapter = stubAdapter(ROWS);
  const root = stubRoot();
  const view = createListView({ root, pageLimit: 50 }, adapter);
  await view.render();
  const f1 = { getAttribute: (n) => (n === 'data-id' ? 'f1' : null), parentNode: root };
  const t1 = { getAttribute: (n) => (n === 'data-id' ? 't1' : null), parentNode: root };
  const handle = { getAttribute: (n) => (n === 'data-drag-handle' ? '1' : null), parentNode: f1 };
  root.ownerDocument = { elementFromPoint: () => t1 };
  root.listeners.pointerdown({ target: handle });
  root.listeners.pointerup({ target: handle, clientX: 5, clientY: 5 });
  assert.strictEqual(adapter.calls.postOrder.length, 0);
});

test('the view source has no timers and no while loops', () => {
  assert.doesNotMatch(SOURCE, /setInterval|setTimeout|while\s*\(/);
});

test('the browser script defines globalThis.ListView when loaded without module', () => {
  const context = {
    WorkQueueRenderer: require('../src/list-renderer.js'),
    WorkQueueListPaging: require('../src/list-paging.js'),
  };
  vm.createContext(context);
  vm.runInContext(SOURCE, context);
  assert.strictEqual(typeof context.ListView.createListView, 'function');
});

test('filter chips show counts from the fetched index', async () => {
  const rows = [
    { id: 'f1', kind: 'feature', severity: 'red' },
    { id: 'f2', kind: 'feature', severity: 'red' },
    { id: 'f3', kind: 'task', severity: 'orange' },
    { id: 'f4', kind: 'fix', severity: 'yellow' },
  ];
  const root = stubRoot();
  const view = createListView({ root, pageLimit: 50 }, stubAdapter(rows));
  await view.render();
  assert.match(root.innerHTML, /filter-chips/);
  assert.match(root.innerHTML, /Critical.*2/);
  assert.match(root.innerHTML, /Blocking.*1/);
  assert.match(root.innerHTML, /Friction.*1/);
  assert.match(root.innerHTML, /All.*4/);
});

test('tapping a filter chip filters rows by severity, All clears it', async () => {
  const rows = [
    { id: 'f1', kind: 'feature', severity: 'red' },
    { id: 'f2', kind: 'feature', severity: 'orange' },
    { id: 'f3', kind: 'feature', severity: 'red' },
  ];
  const root = stubRoot();
  const view = createListView({ root, pageLimit: 50 }, stubAdapter(rows));
  await view.render();
  assert.match(root.innerHTML, /data-id="f1"/);
  assert.match(root.innerHTML, /data-id="f2"/);
  assert.match(root.innerHTML, /data-id="f3"/);
  const redTarget = { getAttribute: (n) => (n === 'data-severity' ? 'red' : null), parentNode: root };
  root.listeners.click({ target: redTarget });
  await settle();
  assert.match(root.innerHTML, /data-id="f1"/);
  assert.doesNotMatch(root.innerHTML, /data-id="f2"/);
  assert.match(root.innerHTML, /data-id="f3"/);
  const allTarget = { getAttribute: (n) => (n === 'data-severity' ? 'none' : null), parentNode: root };
  root.listeners.click({ target: allTarget });
  await settle();
  assert.match(root.innerHTML, /data-id="f1"/);
  assert.match(root.innerHTML, /data-id="f2"/);
  assert.match(root.innerHTML, /data-id="f3"/);
});

test('list rows show severity colours and are at least 40px tall', () => {
  const cssSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'list-view.css'), 'utf8');
  assert.match(cssSource, /\.severity-red\s*\{[^}]*background-color:/);
  assert.match(cssSource, /\.severity-orange\s*\{[^}]*background-color:/);
  assert.match(cssSource, /\.severity-yellow\s*\{[^}]*background-color:/);
  assert.match(cssSource, /\.severity-muted\s*\{[^}]*background-color:/);
  assert.match(cssSource, /\.row\s*\{[^}]*min-height:\s*40px/);
  assert.match(cssSource, /\.row\s+\.chip\s*\{[^}]*background-color:/);
  assert.match(cssSource, /\.row\s+\.chip\s*\{[^}]*padding:/);
  assert.match(cssSource, /\.row\s+\.chip\s*\{[^}]*border-radius:/);
});

test('Show more fetches the next page and appends rows', async () => {
  const allRows = [
    { id: 'f1', kind: 'feature', parent: null, number: '1', depth: 0, severity: 'none', chip: null, reason: '', collapsed: false },
    { id: 'f2', kind: 'feature', parent: null, number: '2', depth: 0, severity: 'none', chip: null, reason: '', collapsed: false },
    { id: 'f3', kind: 'feature', parent: null, number: '3', depth: 0, severity: 'none', chip: null, reason: '', collapsed: false },
    { id: 'f4', kind: 'feature', parent: null, number: '4', depth: 0, severity: 'none', chip: null, reason: '', collapsed: false },
  ];
  const fetchCalls = [];
  const root = stubRoot();
  const adapter = {
    fetchIndex: async () => allRows,
    fetchPage: async (offset, limit) => {
      fetchCalls.push({ offset, limit });
      return allRows.slice(offset, offset + limit);
    },
    postOrder: () => Promise.resolve(),
  };
  const view = createListView({ root, pageLimit: 2 }, adapter);
  await view.render();
  assert.match(root.innerHTML, /data-id="f1"/);
  assert.match(root.innerHTML, /data-id="f2"/);
  assert.doesNotMatch(root.innerHTML, /data-id="f3"/);
  assert.doesNotMatch(root.innerHTML, /data-id="f4"/);
  assert.match(root.innerHTML, /data-action="show-more"/);
  const showMoreTarget = { getAttribute: (n) => (n === 'data-action' ? 'show-more' : null), parentNode: root };
  root.listeners.click({ target: showMoreTarget });
  // Wait for the async fetch to complete
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.match(root.innerHTML, /data-id="f3"/);
  assert.match(root.innerHTML, /data-id="f4"/);
  assert.strictEqual(fetchCalls.length, 2);
  assert.deepStrictEqual(fetchCalls[0], { offset: 0, limit: 2 });
  assert.deepStrictEqual(fetchCalls[1], { offset: 2, limit: 2 });
});

function many(n, extra) {
  return Array.from({ length: n }, (_, i) => Object.assign(
    { id: 'f' + (i + 1), kind: 'feature', parent: null, number: String(i + 1), depth: 0, severity: null, chip: null, reason: '', collapsed: false, hasChildren: false },
    extra ? extra(i + 1) : {}));
}

// An adapter that records page requests and fails when told to.
function pagedAdapter(rows) {
  const adapter = stubAdapter(rows);
  const page = adapter.fetchPage;
  adapter.requests = [];
  adapter.fail = null;
  adapter.fetchPage = (offset, limit, severity) => {
    adapter.requests.push(severity ? [offset, limit, severity] : [offset, limit]);
    if (adapter.fail) return adapter.fail();
    return page(offset, limit, severity);
  };
  return adapter;
}

const shownIds = (root) => [...root.innerHTML.matchAll(/data-id="([^"]+)"/g)].map((m) => m[1]);

for (const [how, fail] of [
  ['rejects', () => Promise.reject(new Error('boom'))],
  ['throws', () => { throw new Error('boom'); }],
  ['answers with something that is not a list', () => Promise.resolve({ error: 'x' })],
]) {
  test('a Show more that ' + how + ' keeps the rows and Retry fetches that page again', async () => {
    const root = stubRoot();
    const adapter = pagedAdapter(many(5));
    const view = createListView({ root, pageLimit: 2 }, adapter);
    await view.render();
    adapter.fail = fail;
    tap(root, { 'data-action': 'show-more' });
    await settle();
    assert.deepStrictEqual(shownIds(root), ['f1', 'f2']);
    assert.match(root.innerHTML, /Could not load more rows\..*data-action="retry"/);
    assert.match(root.innerHTML, /data-severity="none"/);
    assert.doesNotMatch(root.innerHTML, /Loading/);
    adapter.fail = null;
    tap(root, { 'data-action': 'retry' });
    await settle();
    assert.deepStrictEqual(adapter.requests, [[0, 2], [2, 2], [2, 2]]);
    assert.deepStrictEqual(shownIds(root), ['f1', 'f2', 'f3', 'f4']);
    assert.doesNotMatch(root.innerHTML, /Could not/);
    assert.match(root.innerHTML, /data-action="show-more"/);
  });
}

test('a severity chip pages through the whole list for that severity, and All returns', async () => {
  // red rows are 3, 6, 9, 12, 15: none of them is wholly inside the first page of 2.
  const rows = many(15, (i) => ({ severity: i % 3 === 0 ? 'red' : null }));
  const root = stubRoot();
  const adapter = pagedAdapter(rows);
  const view = createListView({ root, pageLimit: 2 }, adapter);
  await view.render();
  tap(root, { 'data-severity': 'red' });
  await settle();
  assert.deepStrictEqual(shownIds(root), ['f3', 'f6']);
  assert.match(root.innerHTML, /Showing first 2 of 5/);
  assert.match(root.innerHTML, /class="filter-chip active" data-severity="red"/);
  tap(root, { 'data-action': 'show-more' });
  await settle();
  assert.deepStrictEqual(shownIds(root), ['f3', 'f6', 'f9', 'f12']);
  tap(root, { 'data-action': 'show-more' });
  await settle();
  assert.match(root.innerHTML, />5 rows</);
  assert.doesNotMatch(root.innerHTML, /show-more/);
  tap(root, { 'data-severity': 'none' });
  await settle();
  assert.deepStrictEqual(adapter.requests, [[0, 2], [0, 2, 'red'], [2, 2, 'red'], [4, 2, 'red'], [0, 2]]);
  assert.deepStrictEqual(shownIds(root), ['f1', 'f2']);
});

test('a failed chip fetch keeps the previous rows and filter, and Retry asks again', async () => {
  const root = stubRoot();
  const adapter = pagedAdapter(many(4, (i) => ({ severity: i === 4 ? 'red' : null })));
  const view = createListView({ root, pageLimit: 2 }, adapter);
  await view.render();
  adapter.fail = () => Promise.reject(new Error('boom'));
  tap(root, { 'data-severity': 'red' });
  await settle();
  assert.deepStrictEqual(shownIds(root), ['f1', 'f2']);
  assert.match(root.innerHTML, /class="filter-chip active" data-severity="none"/);
  adapter.fail = null;
  tap(root, { 'data-action': 'retry' });
  await settle();
  assert.deepStrictEqual(shownIds(root), ['f4']);
});

test('a late reply for an earlier filter is ignored', async () => {
  const root = stubRoot();
  const adapter = pagedAdapter(many(4, (i) => ({ severity: i === 4 ? 'red' : null })));
  const view = createListView({ root, pageLimit: 2 }, adapter);
  await view.render();
  let release;
  adapter.fail = () => new Promise((resolve) => { release = resolve; });
  tap(root, { 'data-action': 'show-more' });
  await settle();
  adapter.fail = null;
  tap(root, { 'data-severity': 'red' });
  await settle();
  release(many(2, () => ({ severity: 'red' }))); // would pass the filter if it were appended
  await settle();
  assert.deepStrictEqual(shownIds(root), ['f4']);
});

test('the filter buttons appear as soon as the index is here, before the first page', async () => {
  const root = stubRoot();
  const adapter = pagedAdapter(many(3));
  adapter.fail = () => new Promise(() => {});
  createListView({ root, pageLimit: 2 }, adapter).render();
  await settle();
  assert.match(root.innerHTML, /All <span class="count">3</);
  assert.match(root.innerHTML, /Loading/);
});

test('a page is 50 rows when the host names no size', async () => {
  const adapter = pagedAdapter(many(60));
  const view = createListView({ root: stubRoot() }, adapter);
  await view.render();
  assert.deepStrictEqual(adapter.requests, [[0, 50]]);
});

test('a filtered list shows matching children of a parent without tapping', async () => {
  const rows = [
    { id: 'f1', kind: 'feature', parent: null, number: '1', depth: 0, severity: 'yellow', chip: 'FRICTION', collapsed: true, hasChildren: true },
    { id: 't1', kind: 'task', parent: 'f1', number: '1.1', depth: 1, severity: 'yellow', chip: 'FRICTION', collapsed: false, hasChildren: false },
  ];
  const root = stubRoot();
  const view = createListView({ root }, stubAdapter(rows));
  await view.render();
  assert.deepStrictEqual(shownIds(root), ['f1']);
  tap(root, { 'data-severity': 'yellow' });
  await settle();
  assert.deepStrictEqual(shownIds(root), ['f1', 't1']);
  assert.doesNotMatch(root.innerHTML, /aria-expanded/);
});

test('turning Sort on leaves the severity filter; choosing a filter turns Sort off', async () => {
  const root = stubRoot();
  const view = createListView({ root }, stubAdapter(many(3, (i) => ({ severity: i === 2 ? 'red' : null }))));
  await view.render();
  tap(root, { 'data-severity': 'red' });
  await settle();
  tap(root, { 'data-action': 'sort' });
  await settle();
  assert.deepStrictEqual(shownIds(root), ['f1', 'f2', 'f3']);
  assert.match(root.innerHTML, /aria-pressed="true">Sort/);
  assert.match(root.innerHTML, /data-drag-handle/);
  tap(root, { 'data-severity': 'red' });
  await settle();
  assert.doesNotMatch(root.innerHTML, /data-drag-handle/);
});

test('a drop posts the order of every feature in the index, and a second drop builds on the first', async () => {
  const adapter = pagedAdapter(many(5));
  const view = createListView({ root: stubRoot(), pageLimit: 3 }, adapter);
  await view.render();
  await view.drop('f3', 'f1');
  await view.drop('f2', 'f3');
  assert.deepStrictEqual(adapter.calls.postOrder, [
    ['f3', 'f1', 'f2', 'f4', 'f5'],
    ['f2', 'f3', 'f1', 'f4', 'f5'],
  ]);
});

test('a moved feature takes its children and blocking fix with it, and numbers follow', async () => {
  const rows = [
    { id: 'f1', kind: 'feature', parent: null, number: '1', depth: 0, severity: null, chip: null, collapsed: false, hasChildren: false },
    { id: 'x1', kind: 'fix', parent: null, number: '2', depth: 0, severity: 'orange', chip: 'BLOCKS 3.1', collapsed: false, hasChildren: false },
    { id: 'f2', kind: 'feature', parent: null, number: '3', depth: 0, severity: null, chip: null, collapsed: false, hasChildren: true },
    { id: 't1', kind: 'task', parent: 'f2', number: '3.1', depth: 1, severity: null, chip: null, collapsed: false, hasChildren: false },
  ];
  const root = stubRoot();
  const view = createListView({ root }, stubAdapter(rows));
  await view.render();
  await view.drop('f2', 'f1');
  assert.deepStrictEqual(shownIds(root), ['x1', 'f2', 't1', 'f1']);
  assert.deepStrictEqual([...root.innerHTML.matchAll(/row-number">([^<]+)</g)].map((m) => m[1]), ['1', '2', '2.1', '3']);
  assert.match(root.innerHTML, /BLOCKS 2\.1/);
  assert.strictEqual(rows[2].number, '3');
  await view.drop('f2', null);
  assert.deepStrictEqual(shownIds(root), ['f1', 'x1', 'f2', 't1']);
  assert.match(root.innerHTML, /BLOCKS 3\.1/);
});

test('a rejected save restores the order, and Retry saves it again', async () => {
  const root = stubRoot();
  const adapter = stubAdapter(many(3));
  const save = adapter.postOrder;
  adapter.postOrder = () => Promise.reject(new Error('boom'));
  const view = createListView({ root }, adapter);
  await view.render();
  await view.drop('f3', 'f1');
  assert.deepStrictEqual(shownIds(root), ['f1', 'f2', 'f3']);
  assert.match(root.innerHTML, /Could not save the new order\./);
  adapter.postOrder = save;
  tap(root, { 'data-action': 'retry' });
  await settle();
  assert.deepStrictEqual(adapter.calls.postOrder, [['f3', 'f1', 'f2']]);
  assert.deepStrictEqual(shownIds(root), ['f3', 'f1', 'f2']);
});

test('a release on the end line ranks the feature last; an abandoned or cancelled drag does nothing', async () => {
  const root = stubRoot();
  const adapter = stubAdapter(many(3));
  const view = createListView({ root }, adapter);
  await view.render();
  tap(root, { 'data-action': 'sort' });
  assert.match(root.innerHTML, /data-drop="end"/);
  const row = (id) => el({ 'data-id': id }, root);
  const handle = el({ 'data-drag-handle': '1' }, row('f1'));
  let under = el({ 'data-drop': 'end' }, root);
  root.ownerDocument = { elementFromPoint: () => under };
  root.listeners.pointerdown({ target: handle });
  root.listeners.pointercancel({ target: handle });
  root.listeners.pointerup({ target: handle, clientX: 1, clientY: 1 });
  root.listeners.pointerdown({ target: handle });
  root.listeners.pointerdown({ target: row('f2') });
  root.listeners.pointerup({ target: row('f2'), clientX: 1, clientY: 1 });
  assert.deepStrictEqual(adapter.calls.postOrder, []);
  root.listeners.pointerdown({ target: handle });
  root.listeners.pointerup({ target: handle, clientX: 1, clientY: 1 });
  assert.deepStrictEqual(adapter.calls.postOrder, [['f2', 'f3', 'f1']]);
});

test('the end line is offered only when every row is loaded', async () => {
  const root = stubRoot();
  const view = createListView({ root, pageLimit: 2 }, stubAdapter(many(3)));
  await view.render();
  tap(root, { 'data-action': 'sort' });
  assert.doesNotMatch(root.innerHTML, /data-drop="end"/);
});

test('a failed first page shows Retry and never says the list is empty; Retry loads it', async () => {
  const root = stubRoot();
  const adapter = pagedAdapter(many(3));
  adapter.fail = () => Promise.reject(new Error('boom'));
  const view = createListView({ root }, adapter);
  await view.render();
  assert.match(root.innerHTML, /Could not load the list\..*data-action="retry"/);
  assert.doesNotMatch(root.innerHTML, /No rows/);
  adapter.fail = null;
  tap(root, { 'data-action': 'retry' });
  await settle();
  assert.deepStrictEqual(shownIds(root), ['f1', 'f2', 'f3']);
});

test('a second tap on Show more while a page is loading asks once', async () => {
  const root = stubRoot();
  const adapter = pagedAdapter(many(5));
  const view = createListView({ root, pageLimit: 2 }, adapter);
  await view.render();
  adapter.fail = () => new Promise(() => {});
  tap(root, { 'data-action': 'show-more' });
  tap(root, { 'data-action': 'show-more' });
  await settle();
  assert.deepStrictEqual(adapter.requests, [[0, 2], [2, 2]]);
  assert.match(root.innerHTML, /Loading more/);
});

test('after a rejected save the next drop starts from the saved order', async () => {
  const adapter = stubAdapter(many(3));
  const save = adapter.postOrder;
  adapter.postOrder = () => Promise.reject(new Error('boom'));
  const view = createListView({ root: stubRoot() }, adapter);
  await view.render();
  await view.drop('f3', 'f1');
  adapter.postOrder = save;
  await view.drop('f2', 'f1');
  assert.deepStrictEqual(adapter.calls.postOrder, [['f2', 'f1', 'f3']]);
});

function pagingHarness(mode) {
  const allRows = [
    { id: 'f1', kind: 'feature', parent: null, number: '1', depth: 0, severity: 'none', chip: null, reason: '', collapsed: false },
    { id: 'f2', kind: 'feature', parent: null, number: '2', depth: 0, severity: 'none', chip: null, reason: '', collapsed: false },
    { id: 'f3', kind: 'feature', parent: null, number: '3', depth: 0, severity: 'none', chip: null, reason: '', collapsed: false },
    { id: 'f4', kind: 'feature', parent: null, number: '4', depth: 0, severity: 'none', chip: null, reason: '', collapsed: false },
  ];
  const fetchCalls = [];
  let indexCalls = 0;
  let failing = false;
  const root = stubRoot();
  const adapter = {
    fetchIndex: async () => { indexCalls++; return allRows; },
    fetchPage: (offset, limit) => {
      fetchCalls.push({ offset, limit });
      if (failing) {
        if (mode === 'throw') throw new Error('page down');
        return Promise.reject(new Error('page down'));
      }
      return Promise.resolve(allRows.slice(offset, offset + limit));
    },
    postOrder: () => Promise.resolve(),
  };
  const view = createListView({ root, pageLimit: 2 }, adapter);
  return {
    root, view, fetchCalls,
    indexCalls: () => indexCalls,
    setFailing: (value) => { failing = value; },
  };
}

function actionTarget(action, root) {
  return { getAttribute: (n) => (n === 'data-action' ? action : null), parentNode: root };
}

function flush() {
  return new Promise((resolve) => setImmediate(resolve));
}

async function assertFailedShowMoreThenRetry(mode) {
  const h = pagingHarness(mode);
  await h.view.render();
  h.setFailing(true);
  h.root.listeners.click({ target: actionTarget('show-more', h.root) });
  await flush();
  assert.match(h.root.innerHTML, /class="retry"/);
  assert.match(h.root.innerHTML, /Could not load more rows\./);
  assert.match(h.root.innerHTML, /data-id="f1"/);
  assert.match(h.root.innerHTML, /data-id="f2"/);
  assert.doesNotMatch(h.root.innerHTML, /data-id="f3"/);
  h.setFailing(false);
  h.root.listeners.click({ target: actionTarget('retry', h.root) });
  await flush();
  assert.deepStrictEqual(h.fetchCalls.slice(1), [{ offset: 2, limit: 2 }, { offset: 2, limit: 2 }]);
  assert.match(h.root.innerHTML, /data-id="f3"/);
  assert.match(h.root.innerHTML, /data-id="f4"/);
  assert.doesNotMatch(h.root.innerHTML, /class="retry"/);
  assert.strictEqual(h.indexCalls(), 1);
}

test('a failed Show more keeps the rows and offers Retry', async () => {
  await assertFailedShowMoreThenRetry('throw');
});

test('a rejected Show more keeps the rows and offers Retry', async () => {
  await assertFailedShowMoreThenRetry('reject');
});
