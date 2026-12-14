'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildRows } = require('../src/row-model.js');
const stub = require('./fixtures/stub-rows.js');

test('the stub data is 2000 rows and its first page has a collapsed feature with children and a red row', () => {
  assert.equal(stub.length, 2000);
  const first = buildRows({ rows: stub }).rows.slice(0, 50);
  const parent = first.find((r) => r.kind === 'feature' && r.hasChildren && r.collapsed);
  assert.ok(parent, 'no collapsed parent in the first page');
  assert.ok(first.some((r) => r.parent === parent.id), 'its children are not in the first page');
  assert.ok(first.some((r) => r.severity === 'red' && r.chip), 'no red row with a chip');
});
