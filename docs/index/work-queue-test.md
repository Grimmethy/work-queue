# work-queue: test/

<!-- wiki-index:start -->
Back to the [[doc/index/work-queue|repo map]].

## list

- `test/list-paging.test.js` -- It tests nextPageRequest and filterCountsFromIndex functions with various input scenarios and assertions.
- `test/list-renderer-builders.test.js` -- A Node test file verifying rowChipHtml, childExpansionHtml, and dragable functions from list-renderer.js.
- `test/list-renderer.test.js` -- A Node test file verifying HTML rendering functions for rows, dragability, and chip filters.
- `test/list-view.test.js` -- Tests for list-view.js covering drag reorder, fetch errors, and parent row expand/collapse behavior.

## other

- `test/adapter-contract.test.js` -- A Node.js test file that drives a list-view module end-to-end with a stub adapter and verifies its five required functions.
- `test/placeholder.test.js` -- A Node.js test file that asserts one plus one equals two.
- `test/queue-filter.test.js` -- It tests queue-filter.js functions including FILTERS, kindOf, matchesFilter, countFilters, and searchRows.
- `test/row-model.test.js` -- The file contains JavaScript test cases for a row-model module, including a mutant ledger and assertions for buildRows and severityOf functions.
- `test/stub-fixture.test.js` -- The file tests that stub data has 2000 rows and its first page contains a collapsed feature with children and a red row.
- `test/vendor.test.js` -- A Node.js test file verifying a vendor script copies module files and a VERSION file into a target folder.
<!-- wiki-index:end -->
