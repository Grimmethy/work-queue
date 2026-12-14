'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { filterChipsHtml, rowHtml, childrenHtml, dragable } = require('../src/list-renderer.js');

test('a red row contains its chip text in the rendered HTML', () => {
  const row = {
    id: 'x1',
    kind: 'fix',
    parent: null,
    number: '3',
    depth: 0,
    severity: 'red',
    chip: 'BLOCKING',
    reason: '',
    collapsed: false
  };
  const html = rowHtml(row);
  assert.ok(html.includes('BLOCKING'), 'HTML should contain the chip text "BLOCKING"');
  assert.ok(html.includes('severity-red'), 'HTML should contain the severity-red class');
});

test('a collapsed parent has no child markup until expanded', () => {
  const parent = {
    id: 'f1',
    kind: 'feature',
    parent: null,
    number: '1',
    depth: 0,
    severity: null,
    chip: null,
    reason: '',
    collapsed: true
  };

  // Collapsed state: no children markup
  const collapsedState = { expandState: false };
  const collapsedHtml = childrenHtml(parent, collapsedState);
  assert.equal(collapsedHtml, '', 'Collapsed parent should return empty string');

  // Expanded state: children markup present
  const expandedState = { f1: true };
  const expandedHtml = childrenHtml(parent, expandedState);
  assert.ok(expandedHtml.includes('children-container'), 'Expanded parent should contain children-container div');
  assert.ok(expandedHtml.includes('f1'), 'Should reference the parent id');
});

test('only features are draggable', () => {
  const feature = { id: 'f1', kind: 'feature' };
  const fix = { id: 'x1', kind: 'fix' };
  const task = { id: 't1', kind: 'task' };

  assert.equal(dragable(feature), true, 'Feature should be draggable');
  assert.equal(dragable(fix), false, 'Fix should not be draggable');
  assert.equal(dragable(task), false, 'Task should not be draggable');
  assert.equal(dragable(null), false, 'Null row should not be draggable');
  assert.equal(dragable({}), false, 'Row without kind should not be draggable');
});

test('filterChipsHtml renders all severity filters with counts', () => {
  const counts = { none: 10, red: 3, orange: 2, yellow: 1, muted: 4 };
  const html = filterChipsHtml(counts, 'red');
  assert.ok(html.includes('filter-chips'), 'Should contain filter-chips container');
  assert.ok(html.includes('All'), 'Should contain All label');
  assert.ok(html.includes('Critical'), 'Should contain Critical label');
  assert.ok(html.includes('active'), 'Should contain active class for red');
  assert.ok(html.includes('count'), 'Should contain count spans');
});

test('a named row shows its name after the number', () => {
  const html = rowHtml({ id: 'f1', kind: 'feature', depth: 0, number: '1', severity: null, chip: null, collapsed: false, name: 'Alpha' });
  assert.ok(html.includes('<span class="row-number">1</span><span class="row-name">Alpha</span>'), html);
});

test('a row with no name renders no name element', () => {
  const html = rowHtml({ id: 'f1', kind: 'feature', depth: 0, number: '1', severity: null, chip: null, collapsed: false });
  assert.ok(!html.includes('row-name'), html);
});

test('a name with < and & is HTML-escaped, and so are the chip and id', () => {
  const html = rowHtml({ id: 'a&b', kind: 'fix', depth: 0, number: '2', severity: 'red', chip: '<i>BLOCKING</i>', collapsed: false, name: 'a < b & c' });
  assert.ok(html.includes('a &lt; b &amp; c'), html);
  assert.ok(html.includes('&lt;i&gt;BLOCKING&lt;/i&gt;'), html);
  assert.ok(html.includes('data-id="a&amp;b"'), html);
  assert.ok(!html.includes('a < b'), html);
});
