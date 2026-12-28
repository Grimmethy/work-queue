'use strict';

// Mutant ledger (hand-applied to src/row-model.js in a scratch copy; each run made `node --test test/row-model.test.js` exit non-zero):
//   M1  severityOf: 'yellow' for every non-feature kind      -- killed by 'a red fix ... / all four severities carry a text chip' and 'severityOf: the overseer value wins'
//   M2  severityOf: critical -> orange instead of red        -- killed by 'severityOf: the overseer value wins'
//   M3  severityOf: review/approved/waiting-merge not muted   -- killed by 'severityOf: the overseer value wins'
//   M4  numbering: count 0 allowed as a given number         -- killed by 'a row numbered 0 does not start the numbering'
//   M5  unmapped kind test inverted                          -- killed by 'an unmapped kind keeps its place'
//   M6  unmapped kind still gets a colour                    -- killed by 'an unmapped kind keeps its place'
//   M7  status copied only when absent (inverted)            -- killed by 'status is copied onto a display row only when the row has one'
//   M8  parent not collapsed-exempt for orange child         -- killed by 'parents are collapsed by default'
//   M9  ranked features sorted in reverse                    -- killed by 'order ranks features among themselves'
//   M10 blocking fix nested under its feature anyway         -- killed by 'a fix under a feature nests like a task'
//   M11 'BLOCKS #n' shown for nested red rows too            -- killed by 'a red fix that blocks nested task 2.3'
//   M12 numbering start uses max instead of min              -- killed by 'a later page of the file keeps its numbers'
//   M13 feature nested under a feature (parent check gone)   -- killed by 'tasks listed away from their feature'
//   M14 show(): plain (unreadable) row keeps kind 'feature'  -- killed by 'one malformed row does not throw, is shown plain where it was, and counts 1' and 'a row with a valid id but no kind is shown as unreadable'

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildRows, severityOf } = require('../src/row-model.js');

const row = (id, kind, extra) => ({ id, kind, parent: null, severity: 'none', reason: '', ...extra });
const feature = (id, extra) => row(id, 'feature', extra);
const task = (id, parent, extra) => row(id, 'task', { parent, ...extra });
const fix = (id, extra) => row(id, 'fix', extra);
const lines = (out) => out.rows.map((r) => `${r.number} ${r.id}`);
const byId = (out, id) => out.rows.find((r) => r.id === id);
const three = () => [feature('f1'), feature('f2'), task('t1', 'f2'), task('t2', 'f2'), task('t3', 'f2')];

test('features, fixes and loose tasks share one number line; a feature with three tasks shows 2.1, 2.2, 2.3', () => {
  const out = buildRows({ rows: [...three(), fix('x1'), task('loose', null), task('orphan', 'gone')] });
  assert.deepEqual(lines(out), ['1 f1', '2 f2', '2.1 t1', '2.2 t2', '2.3 t3', '3 x1', '4 loose', '5 orphan']);
  assert.deepEqual(out.rows.map((r) => r.depth), [0, 0, 1, 1, 1, 0, 0, 0]);
  assert.equal(byId(out, 't2').parent, 'f2');
  assert.equal(byId(out, 'orphan').parent, null);
  assert.equal(out.note.malformed, 0);
});

test('tasks listed away from their feature still nest under it, and only features hold rows', () => {
  const out = buildRows({ rows: [task('t1', 'f1'), fix('x1'), feature('f1'), task('under-fix', 'x1'), feature('f2', { parent: 'f1' })] });
  assert.deepEqual(lines(out), ['1 x1', '2 f1', '2.1 t1', '3 under-fix', '4 f2']);
});

test('a fix under a feature nests like a task, unless it blocks a row: then it is top-level above it', () => {
  const rows = (blocks) => [...three(), fix('x1', { parent: 'f2', severity: 'red', blocks })];
  assert.deepEqual(lines(buildRows({ rows: rows() })), ['1 f1', '2 f2', '2.1 t1', '2.2 t2', '2.3 t3', '2.4 x1']);
  assert.deepEqual(lines(buildRows({ rows: rows(['t1']) })), ['1 f1', '2 x1', '3 f2', '3.1 t1', '3.2 t2', '3.3 t3']);
});

test('a red fix that blocks nested task 2.3 sits directly above its feature with chip BLOCKS 2.3', () => {
  const out = buildRows({ rows: [...three(), fix('x1', { severity: 'red', blocks: ['t3'] })] });
  assert.deepEqual(lines(out), ['1 f1', '2 x1', '3 f2', '3.1 t1', '3.2 t2', '3.3 t3']);
  assert.equal(byId(out, 'x1').chip, 'BLOCKS 3.3');
  assert.equal(byId(out, 'x1').depth, 0);

  // With nothing above the feature the same link reads 2.3.
  const second = buildRows({ rows: [three()[1], ...three().slice(2), fix('x1', { severity: 'red', blocks: 't3' })] });
  assert.deepEqual(lines(second), ['1 x1', '2 f2', '2.1 t1', '2.2 t2', '2.3 t3']);
  assert.equal(byId(second, 'x1').chip, 'BLOCKS 2.3');
});

test('a top-level blocked row reads BLOCKS #n when red and BLOCKS n when orange', () => {
  const rows = (severity) => [feature('f1'), feature('f2'), fix('x1', { severity, blocks: ['f2'] })];
  assert.deepEqual(lines(buildRows({ rows: rows('red') })), ['1 f1', '2 x1', '3 f2']);
  assert.equal(byId(buildRows({ rows: rows('red') }), 'x1').chip, 'BLOCKS #3');
  assert.equal(byId(buildRows({ rows: rows('orange') }), 'x1').chip, 'BLOCKS 3');
});

test('a fix with several blocked rows goes above the highest one; a link to a row not in the list is ignored', () => {
  const rows = [feature('f1'), task('a', 'f1'), feature('f2'), task('b', 'f2'),
    fix('x1', { severity: 'orange', blocks: ['b', 'a'] }), fix('x2', { severity: 'orange', blocks: ['merged-away'] })];
  const out = buildRows({ rows });
  assert.deepEqual(lines(out), ['1 x1', '2 f1', '2.1 a', '3 f2', '3.1 b', '4 x2']);
  assert.equal(byId(out, 'x1').chip, 'BLOCKS 2.1');
  assert.equal(byId(out, 'x2').chip, 'BLOCKING');
});

test('chains of blockers stack upwards, and rows that block each other are each shown once', () => {
  const chain = buildRows({ rows: [feature('f1'), task('t1', 'f1'), fix('x1', { severity: 'red', blocks: ['t1'] }), fix('x2', { severity: 'red', blocks: ['x1'] })] });
  assert.deepEqual(lines(chain), ['1 x2', '2 x1', '3 f1', '3.1 t1']);
  assert.equal(byId(chain, 'x2').chip, 'BLOCKS #2');

  const loop = buildRows({ rows: [fix('x1', { blocks: ['x2'] }), fix('x2', { blocks: ['x1'] }), fix('self', { blocks: ['self'] })] });
  assert.deepEqual(loop.rows.map((r) => r.id), ['self', 'x2', 'x1']);
});

test('parents are collapsed by default except a parent with a red or orange child', () => {
  const rows = [feature('f1'), task('a', 'f1', { severity: 'yellow' }), task('a2', 'f1', { severity: 'muted' }),
    feature('f2'), task('b', 'f2', { severity: 'red' }), feature('f3'), task('c', 'f3'), task('c2', 'f3', { severity: 'orange' }), feature('f4')];
  const out = buildRows({ rows });
  assert.deepEqual(['f1', 'f2', 'f3', 'f4'].map((id) => byId(out, id).collapsed), [true, false, false, false]);
});

test('a parent row is marked hasChildren true and a leaf false', () => {
  const out = buildRows({ rows: three() });
  assert.strictEqual(byId(out, 'f2').hasChildren, true);
  assert.strictEqual(byId(out, 'f1').hasChildren, false);
  assert.strictEqual(byId(out, 't1').hasChildren, false);
});

test('all four severities carry a text chip', () => {
  const out = buildRows({ rows: ['red', 'orange', 'yellow', 'muted'].map((severity) => fix(severity, { severity })) });
  assert.deepEqual(out.rows.map((r) => [r.severity, r.chip]),
    [['red', 'BLOCKING'], ['orange', 'BLOCKING'], ['yellow', 'FRICTION'], ['muted', 'IN REVIEW']]);
  const critical = buildRows({ rows: [fix('x', { severity: 'red', critical: true })] });
  assert.equal(critical.rows[0].chip, 'CRITICAL');
  const reviewed = buildRows({ rows: [feature('f'), fix('x', { severity: 'muted', blocks: ['f'] })] });
  assert.equal(byId(reviewed, 'x').chip, 'IN REVIEW');
  assert.equal(buildRows({ rows: [feature('f')] }).rows[0].chip, null);
});

test('severityOf: the overseer value wins, and a row without one is judged from its fields', () => {
  assert.equal(severityOf({ kind: 'fix', severity: 'yellow', critical: true }), 'yellow');
  assert.equal(severityOf({ kind: 'fix', severity: 'none', critical: true }), null);
  assert.equal(severityOf({ kind: 'fix', severity: 'purple' }), null);
  assert.equal(severityOf({ kind: 'task', critical: true }), 'red');
  assert.equal(severityOf({ kind: 'fix', premium: true, blocksTopRanked: true }), 'red');
  assert.equal(severityOf({ kind: 'fix', premium: true, stageCannotComplete: true }), 'red');
  assert.equal(severityOf({ kind: 'fix', premium: true, blocks: ['t1'] }), 'orange');
  assert.equal(severityOf({ kind: 'fix', blocks: ['t1'] }), 'yellow');
  assert.equal(severityOf({ kind: 'fix' }), 'yellow');
  for (const status of ['review', 'approved', 'waiting-merge']) assert.equal(severityOf({ kind: 'fix', critical: true, status }), 'muted');
  assert.equal(severityOf({ kind: 'feature' }), null);
  assert.equal(severityOf(null), null);
});

test('one malformed row does not throw, is shown plain where it was, and counts 1', () => {
  const out = buildRows({ rows: [feature('f1'), { id: 'bad', kind: 'fix', parent: 7, severity: 'red' }, feature('f2')] });
  assert.equal(out.note.malformed, 1);
  assert.deepEqual(lines(out), ['1 f1', '2 bad', '3 f2']);
  assert.deepEqual(byId(out, 'bad'), { id: 'bad', kind: 'unreadable', parent: null, number: '2', depth: 0, severity: null, chip: null, reason: '', name: '', collapsed: false, hasChildren: false });
});

test('every kind of unreadable row is shown plain and counted, never thrown', () => {
  const bad = [null, 5, {}, { id: 'k' }, { id: '', kind: 'task' }, fix('s', { severity: 'purple' }), fix('r', { reason: 4 }),
    fix('n', { number: 'soon' }), fix('b', { blocks: [3] }), feature('dup'), fix('dup', { severity: 'red' })];
  const out = buildRows({ rows: bad });
  assert.equal(out.note.malformed, bad.length - 1); // the first 'dup' is good
  assert.equal(out.rows.length, bad.length);
  assert.ok(out.rows.every((r) => r.severity === null && r.chip === null));
  assert.equal(out.rows.filter((r) => r.kind === 'unreadable').length, bad.length - 1); // only the good 'dup' keeps its kind
});

test('missing input gives an empty list', () => {
  for (const input of [undefined, null, {}, { rows: 'x' }]) assert.deepEqual(buildRows(input), { rows: [], note: { malformed: 0, unmapped_kind: 0 } });
});

test('order ranks features among themselves and leaves fixes and tasks in their places', () => {
  const rows = [feature('a'), fix('x'), feature('b'), task('t', 'a'), feature('c')];
  assert.deepEqual(lines(buildRows({ rows, order: ['c', 'a', 'x'] })), ['1 c', '2 x', '3 b', '4 a', '4.1 t']);
  assert.deepEqual(lines(buildRows({ rows, order: 'nope' })), ['1 a', '1.1 t', '2 x', '3 b', '4 c']);
});

test('a later page of the file keeps its numbers', () => {
  const rows = [feature('f', { number: 51 }), task('t', 'f', { number: '51.1' }), fix('x', { number: 52, blocks: ['t'] })];
  assert.deepEqual(lines(buildRows({ rows })), ['51 x', '52 f', '52.1 t']);
});

test('the same input gives the same output and the input is not changed', () => {
  const rows = [...three(), fix('x1', { severity: 'red', blocks: ['t3'] })];
  rows.forEach((r) => Object.freeze(r));
  const input = Object.freeze({ rows: Object.freeze(rows), order: Object.freeze(['f2', 'f1']) });
  assert.deepEqual(buildRows(input), buildRows(input));
});

test('loads as a classic browser script, using no I/O, clock or timer', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'row-model.js'), 'utf8');
  const context = vm.createContext({});
  vm.runInContext(source, context);
  assert.equal(context.WorkQueueRows.buildRows({ rows: [feature('f')] }).rows[0].number, '1');
  assert.doesNotMatch(source, /require\(|setTimeout|setInterval|Date\b|Math\.random|fetch\(/);
});

test('a named row keeps its name, and a row without one gets an empty name', () => {
  const out = buildRows({ rows: [feature('f', { name: 'Alpha' }), feature('g')] });
  assert.equal(byId(out, 'f').name, 'Alpha');
  assert.equal(byId(out, 'g').name, '');
});

test('a name with < and & is kept verbatim in the model; escaping happens in the renderer', () => {
  const out = buildRows({ rows: [feature('f', { name: 'a < b & c' })] });
  assert.equal(out.rows[0].name, 'a < b & c');
});

test('an unmapped kind keeps its place, is neutral (no colour, no chip) and is counted in note.unmapped_kind', () => {
  const out = buildRows({ rows: [feature('f1'), row('e1', 'epic', { severity: 'red', blocks: ['f1'] }), feature('f2')] });
  assert.deepEqual(lines(out), ['1 f1', '2 e1', '3 f2']);
  assert.equal(byId(out, 'e1').kind, 'epic');
  assert.equal(byId(out, 'e1').severity, null);
  assert.equal(byId(out, 'e1').chip, null);
  assert.equal(out.note.unmapped_kind, 1);
  assert.equal(out.note.malformed, 0);
});

test('a row numbered 0 does not start the numbering; numbering starts at 1', () => {
  assert.deepEqual(lines(buildRows({ rows: [feature('f', { number: 0 }), feature('g')] })), ['1 f', '2 g']);
});

test('status is copied onto a display row only when the row has one', () => {
  const out = buildRows({ rows: [feature('f', { status: 'review' }), feature('g')] });
  assert.equal(byId(out, 'f').status, 'review');
  assert.equal(Object.prototype.hasOwnProperty.call(byId(out, 'g'), 'status'), false);
});

test('a row with a valid id but no kind is shown as unreadable, never as a draggable feature', () => {
  const out = buildRows({ rows: [feature('f1'), { id: 'nk', parent: null, severity: 'none', reason: '' }] });
  assert.equal(out.note.malformed, 1);
  assert.notEqual(byId(out, 'nk').kind, 'feature');
  assert.equal(byId(out, 'nk').kind, 'unreadable');
});

test('a well-formed row still reports its own kind from show()', () => {
  const out = buildRows({ rows: [feature('f1'), task('t1', 'f1'), fix('x1')] });
  assert.equal(byId(out, 'f1').kind, 'feature');
  assert.equal(byId(out, 't1').kind, 'task');
  assert.equal(byId(out, 'x1').kind, 'fix');
});
