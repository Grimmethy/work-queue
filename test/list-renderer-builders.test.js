'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { rowChipHtml, childExpansionHtml, dragable } = require('../src/list-renderer.js');

test('childExpansionHtml returns nothing for a row without children', () => {
  assert.equal(childExpansionHtml({ id: 'f1', collapsed: true }), '');
  assert.equal(childExpansionHtml({ id: 'f1', hasChildren: false }), '');
});

test('childExpansionHtml returns a button with aria-expanded from the collapsed state', () => {
  const collapsed = childExpansionHtml({ id: 'f1', hasChildren: true, collapsed: true });
  assert.ok(collapsed.startsWith('<button'), collapsed);
  assert.ok(collapsed.includes('aria-expanded="false"'), collapsed);
  const open = childExpansionHtml({ id: 'f1', hasChildren: true, collapsed: false });
  assert.ok(open.includes('aria-expanded="true"'), open);
});

test('rowChipHtml escapes the chip text', () => {
  const html = rowChipHtml({ chip: '<b>&' });
  assert.ok(html.includes('&lt;b&gt;&amp;'), html);
  assert.ok(!html.includes('<b>'), html);
});

test('rowChipHtml returns nothing when the row has no chip', () => {
  assert.equal(rowChipHtml({}), '');
});

test('dragable is false for a row without kind', () => {
  assert.equal(dragable({ id: 'x' }), false);
});

test('the builders work with no document global', () => {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'document');
  const saved = globalThis.document;
  delete globalThis.document;
  try {
    assert.equal(typeof rowChipHtml({ chip: 'x' }), 'string');
    assert.equal(typeof childExpansionHtml({ hasChildren: true }), 'string');
  } finally {
    if (had) globalThis.document = saved;
  }
});
