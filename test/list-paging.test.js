'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { nextPageRequest, filterCountsFromIndex } = require('../src/list-paging.js');

test('nextPageRequest: default limit is 50 when omitted', () => {
  assert.deepEqual(nextPageRequest({ offset: 0 }, 200), { offset: 50, limit: 50 });
  assert.deepEqual(nextPageRequest({ offset: 50 }, 200), { offset: 100, limit: 50 });
});

test('nextPageRequest: advances offset by limit, keeps limit', () => {
  assert.deepEqual(nextPageRequest({ offset: 0, limit: 25 }, 100), { offset: 25, limit: 25 });
  assert.deepEqual(nextPageRequest({ offset: 50, limit: 25 }, 100), { offset: 75, limit: 25 });
});

test('nextPageRequest: returns limit: 0 when at or past total', () => {
  assert.deepEqual(nextPageRequest({ offset: 50, limit: 50 }, 50), { offset: 50, limit: 0 });
  assert.deepEqual(nextPageRequest({ offset: 100, limit: 50 }, 50), { offset: 100, limit: 0 });
  assert.deepEqual(nextPageRequest({ offset: 0, limit: 100 }, 50), { offset: 0, limit: 0 });
});

test('nextPageRequest: exact-fit boundary (offset + limit === total) returns limit: 0', () => {
  assert.deepEqual(nextPageRequest({ offset: 40, limit: 10 }, 50), { offset: 40, limit: 0 });
});

test('nextPageRequest: empty page object defaults offset to 0 and limit to 50', () => {
  assert.deepEqual(nextPageRequest({}, 100), { offset: 50, limit: 50 });
});

test('nextPageRequest: null page object defaults offset to 0 and limit to 50', () => {
  assert.deepEqual(nextPageRequest(null, 100), { offset: 50, limit: 50 });
});

test('filterCountsFromIndex: empty array returns empty maps', () => {
  assert.deepEqual(filterCountsFromIndex([]), { byKind: {}, bySeverity: {} });
});

test('filterCountsFromIndex: single row', () => {
  assert.deepEqual(filterCountsFromIndex([{ kind: 'feature', severity: 'red' }]),
    { byKind: { feature: 1 }, bySeverity: { red: 1 } });
});

test('filterCountsFromIndex: multiple kinds and severities', () => {
  const rows = [
    { kind: 'feature', severity: 'red' },
    { kind: 'fix', severity: 'orange' },
    { kind: 'task', severity: 'yellow' },
    { kind: 'feature', severity: 'muted' },
  ];
  const result = filterCountsFromIndex(rows);
  assert.deepEqual(result.byKind, { feature: 2, fix: 1, task: 1 });
  assert.deepEqual(result.bySeverity, { red: 1, orange: 1, yellow: 1, muted: 1 });
});

test('filterCountsFromIndex: deduplicates correctly across rows', () => {
  const rows = [
    { kind: 'feature', severity: 'red' },
    { kind: 'feature', severity: 'red' },
    { kind: 'fix', severity: 'red' },
  ];
  const result = filterCountsFromIndex(rows);
  assert.deepEqual(result.byKind, { feature: 2, fix: 1 });
  assert.deepEqual(result.bySeverity, { red: 3 });
});

test('filterCountsFromIndex: rows missing kind or severity are keyed as undefined', () => {
  const result = filterCountsFromIndex([{ severity: 'red' }, { kind: 'fix' }, {}]);
  assert.deepEqual(result.byKind, { undefined: 2, fix: 1 });
  assert.deepEqual(result.bySeverity, { red: 1, undefined: 2 });
});

test('filterCountsFromIndex: non-array input is treated as empty', () => {
  assert.deepEqual(filterCountsFromIndex(null), { byKind: {}, bySeverity: {} });
  assert.deepEqual(filterCountsFromIndex('hello'), { byKind: {}, bySeverity: {} });
});
