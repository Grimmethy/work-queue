'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildRows } = require('../src/row-model.js');
const { FILTERS, kindOf, matchesFilter, countFilters, searchRows } = require('../src/queue-filter.js');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'src', 'queue-filter.js'), 'utf8');
const row = (id, kind, extra) => ({ id, kind, parent: null, severity: 'none', reason: '', ...extra });
const ids = (rows) => rows.map((r) => r.id);

test('the eleven filters, in button order', () => {
  assert.deepEqual(FILTERS, ['pending', 'drafting', 'review', 'approved', 'blocked', 'needs-clarification', 'coordinating',
    'awaiting-confirm', 'done', 'adhoc', 'fixes']);
});

test('kindOf names every known kind and calls any other one unknown', () => {
  for (const kind of ['feature', 'fix', 'task', 'lane', 'hub', 'adhoc']) assert.equal(kindOf({ kind }), kind);
  for (const value of [{ kind: 'robot' }, {}, null, undefined]) assert.equal(kindOf(value), 'unknown');
});

test('each queue status counts under its own filter only', () => {
  const expected = {
    pending: 'pending', queued: 'pending', drafting: 'drafting', review: 'review', approved: 'approved', blocked: 'blocked',
    'needs-clarification': 'needs-clarification', coordinating: 'coordinating', 'awaiting-confirm': 'awaiting-confirm',
    done: 'done', 'waiting-merge': 'done', adhoc: 'adhoc'
  };
  for (const [status, filter] of Object.entries(expected)) {
    assert.deepEqual(FILTERS.filter((f) => matchesFilter(row('t', 'task', { status }), f)), [filter], status);
  }
});

test('the kind filters take their kind whatever its status', () => {
  const only = (kind) => FILTERS.filter((f) => matchesFilter(row('r', kind, { status: 'blocked' }), f));
  assert.deepEqual(only('hub'), ['blocked', 'coordinating']);
  assert.deepEqual(only('adhoc'), ['blocked', 'adhoc']);
  assert.deepEqual(only('fix'), ['blocked', 'fixes']);
  assert.deepEqual(only('lane'), ['blocked']);
});

test('a hub row that is Blocked and Needs Clarification counts under both filters and under all-rows', () => {
  const counts = countFilters([row('h1', 'hub', { status: ['blocked', 'needs-clarification'] })]);
  assert.equal(counts.all, 1);
  assert.equal(counts.blocked, 1);
  assert.equal(counts['needs-clarification'], 1);
  assert.equal(counts.coordinating, 1);
  assert.equal(counts.pending, 0);
});

test('countFilters names every filter, with 0 for none, and takes anything that is not a list as empty', () => {
  const none = Object.fromEntries(FILTERS.map((f) => [f, 0]));
  for (const input of [[], undefined, null, 'x', { length: 3 }]) assert.deepEqual(countFilters(input), { all: 0, ...none });
  assert.deepEqual(countFilters([null]), { all: 1, ...none });
});

test('no filter, "all" and an unknown filter show every row', () => {
  for (const filter of [null, undefined, '', 'all', 'no-such-tab']) assert.equal(matchesFilter(row('t', 'task'), filter), true);
});

test('a lane row with an unknown kind is kept as a neutral row and increments unmapped_kind', () => {
  const out = buildRows({ rows: [row('f1', 'feature'), row('z', 'lane-v2', { parent: 'f1', severity: 'red', status: 'blocked' }), row('p', 'lane')] });
  assert.deepEqual(out.note, { malformed: 0, unmapped_kind: 1 });
  assert.deepEqual(out.rows.map((r) => `${r.number} ${r.id} ${r.kind}`), ['1 f1 feature', '1.1 z lane-v2', '2 p lane']);
  const kept = out.rows[1];
  assert.equal(kept.severity, null);
  assert.equal(kept.chip, null);
  assert.equal(kindOf(kept), 'unknown');
  assert.equal(countFilters(out.rows).all, 3);
  assert.equal(countFilters(out.rows).blocked, 1);
});

test('lane, hub and adhoc rows are read like any other row', () => {
  const out = buildRows({ rows: [row('l', 'lane', { severity: 'red' }), row('h', 'hub'), row('a', 'adhoc')] });
  assert.deepEqual(out.note, { malformed: 0, unmapped_kind: 0 });
  assert.deepEqual(out.rows.map((r) => r.kind), ['lane', 'hub', 'adhoc']);
  assert.equal(out.rows[0].severity, 'red');
});

test('the display rows keep the status the filters read, and have none when the row had none', () => {
  const out = buildRows({ rows: [row('a', 'task', { status: 'review' }), row('b', 'task')] });
  assert.equal(countFilters(out.rows).review, 1);
  assert.equal('status' in out.rows[1], false);
});

test('search takes every word, in any searched field, whatever the case', () => {
  const rows = [
    row('adhoc-fix-the-gate', 'fix', { name: 'Fix the Gate', number: '4', reason: 'blocks the merger' }),
    row('other', 'task', { title: 'Phone layout', chip: 'BLOCKS 2.3' }),
    null
  ];
  assert.deepEqual(ids(searchRows(rows, 'GATE merger')), ['adhoc-fix-the-gate']);
  assert.deepEqual(ids(searchRows(rows, 'phone')), ['other']);
  assert.deepEqual(ids(searchRows(rows, '2.3')), ['other']);
  assert.deepEqual(ids(searchRows(rows, 'gate phone')), []);
  assert.deepEqual(searchRows(rows, '  '), rows);
  assert.deepEqual(searchRows(rows, undefined), rows);
  assert.notEqual(searchRows(rows, ''), rows);
  assert.deepEqual(searchRows('x', 'a'), []);
});

test('it is a classic script too, with no timer, clock, loop or network call', () => {
  const sandbox = {};
  sandbox.globalThis = sandbox;
  vm.runInNewContext(SOURCE, sandbox);
  assert.equal(typeof sandbox.WorkQueueFilter.countFilters, 'function');
  for (const banned of ['setInterval', 'setTimeout', 'while (', 'while(', 'Date', 'fetch(', 'XMLHttpRequest']) {
    assert.equal(SOURCE.includes(banned), false, banned);
  }
});
