'use strict';

// Mutant ledger (hand-applied to src/list-renderer.js in a scratch copy; each run made `node --test test/list-renderer-builders.test.js` exit non-zero):
//   M1  rowChipHtml: quotes not escaped                         -- killed by 'rowChipHtml escapes quotes in the chip text'
//   M2  rowChipHtml: span wrapper dropped                       -- killed by 'rowChipHtml wraps the chip text in a span with class chip'
//   M3  dragable: true for any kind                             -- killed by 'dragable is true only for features'
//   M4  childExpansionHtml: unset collapsed means collapsed     -- killed by 'childExpansionHtml is expanded when collapsed is unset'
//   M5  childExpansionHtml: aria-label and glyph swapped for collapsed -- killed by 'childExpansionHtml labels and glyph follow the collapsed state'
//   M6  rowChipHtml: null chip renders a chip element            -- killed by 'rowChipHtml returns nothing for a null chip'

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

test('childExpansionHtml is expanded when collapsed is unset', () => {
  const html = childExpansionHtml({ id: 'f1', hasChildren: true });
  assert.ok(html.includes('aria-expanded="true"'), html);
});

test('childExpansionHtml labels and glyph follow the collapsed state', () => {
  const collapsed = childExpansionHtml({ id: 'f1', hasChildren: true, collapsed: true });
  assert.ok(collapsed.includes('aria-label="Show items"'), collapsed);
  assert.ok(collapsed.includes('&#9656;'), collapsed);
  const open = childExpansionHtml({ id: 'f1', hasChildren: true, collapsed: false });
  assert.ok(open.includes('aria-label="Hide items"'), open);
  assert.ok(open.includes('&#9662;'), open);
});

test('rowChipHtml escapes the chip text', () => {
  const html = rowChipHtml({ chip: '<b>&' });
  assert.ok(html.includes('&lt;b&gt;&amp;'), html);
  assert.ok(!html.includes('<b>'), html);
});

test('rowChipHtml escapes quotes in the chip text', () => {
  assert.equal(rowChipHtml({ chip: "'\"" }), '<span class="chip">&#39;&quot;</span>');
});

test('rowChipHtml wraps the chip text in a span with class chip', () => {
  assert.equal(rowChipHtml({ chip: 'BLOCKING' }), '<span class="chip">BLOCKING</span>');
});

test('rowChipHtml returns nothing when the row has no chip', () => {
  assert.equal(rowChipHtml({}), '');
});

test('rowChipHtml returns nothing for a null chip', () => {
  assert.equal(rowChipHtml({ chip: null }), '');
});

test('dragable is false for a row without kind', () => {
  assert.equal(dragable({ id: 'x' }), false);
});

test('dragable is true only for features', () => {
  assert.equal(dragable({ id: 'f1', kind: 'feature' }), true);
  assert.equal(dragable({ id: 't1', kind: 'task' }), false);
  assert.equal(dragable({ id: 'x1', kind: 'fix' }), false);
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
