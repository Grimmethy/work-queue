'use strict';

// The stub data of the list checks: 2000 order file rows, made here so the repo does not carry them as a file.
// Kinds and severities take turns. Rows 8 and 11 sit under feature stub-0004, which puts a collapsed parent with
// children in the first page; every row from 201 on sits under stub-0038.
const KINDS = ['feature', 'task', 'fix'];
const SEVERITIES = ['red', 'orange', 'yellow', 'muted'];

function parentOf(n) {
  if (n === 8 || n === 11) return 'stub-0004';
  return n > 200 ? 'stub-0038' : null;
}

module.exports = Array.from({ length: 2000 }, (_, i) => {
  const n = i + 1;
  const pad = String(n).padStart(4, '0');
  return { id: 'stub-' + pad, name: 'Stub item ' + pad, kind: KINDS[i % 3], severity: SEVERITIES[i % 4], parent: parentOf(n), number: n };
});
