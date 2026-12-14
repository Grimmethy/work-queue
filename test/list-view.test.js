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
    fetchPage: async (offset, limit) => rows.slice(offset, offset + limit),
    postOrder: (ids) => { calls.postOrder.push(ids.slice()); return Promise.resolve(); },
  };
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

test('only feature rows get a drag handle', async () => {
  const root = stubRoot();
  const view = createListView({ root, pageLimit: 50 }, stubAdapter(ROWS));
  await view.render();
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
  assert.match(root.innerHTML, /data-id="f1"/);
  assert.doesNotMatch(root.innerHTML, /data-id="f2"/);
  assert.match(root.innerHTML, /data-id="f3"/);
  const allTarget = { getAttribute: (n) => (n === 'data-severity' ? 'none' : null), parentNode: root };
  root.listeners.click({ target: allTarget });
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
