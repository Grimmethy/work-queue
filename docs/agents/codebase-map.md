# Codebase Map

Where each file of work-queue is, and what it is for. Written once by the wiki index from git's file list; add or correct
rows by hand. The last column of each table, Context, holds wiki links only.

## Section 1 — root folder

| File | What it is for | Context |
|---|---|---|
| `.gitignore` | The file contains a single entry: task-logs/. | [[doc/index/work-queue-root]] |
| `LICENSE` | It grants MIT license rights to use, copy, modify, merge, publish, distribute, sublicense, and sell the software under specified conditions. | [[doc/index/work-queue-root]] |
| `README.md` | A README documenting a ranked work queue module with row model, filters, list view, and host adapter contract. | [[doc/index/work-queue-root]] |
| `VERSION` | The file contains the version number 0.2.0. | [[doc/index/work-queue-root]] |
| `package.json` | It defines a Node.js package named work-queue with test and vendor scripts. | [[doc/index/work-queue-root]] |

## Section 2 — `browser-check/`

| File | What it is for | Context |
|---|---|---|
| `browser-check/list-375.js` | A Node script that serves a 2000-row fixture and drives headless Chromium to test a list view at 375px. | [[doc/index/work-queue-browser-check]] |

## Section 3 — `scripts/`

| File | What it is for | Context |
|---|---|---|
| `scripts/vendor.js` | A Node script that copies dist files and a VERSION file into a target folder, with exit codes for success, failure, or missing arguments. | [[doc/index/work-queue-scripts]] |

## Section 4 — `src/`

| File | What it is for | Context |
|---|---|---|
| `src/list-paging.js` | It defines four synchronous functions for list paging, filter counts, severity counts, and feature order merging. | [[doc/index/work-queue-src]] |
| `src/list-renderer.js` | Pure HTML builders for a unified list view with dual-mode export for browser globals and Node modules. | [[doc/index/work-queue-src]] |
| `src/list-view.css` | A CSS file defining styles for a work-queue list layout at 375 px viewport width. | [[doc/index/work-queue-src]] |
| `src/list-view.js` | A JavaScript module defining a list view that wires a renderer and paging helpers to a host-supplied adapter. | [[doc/index/work-queue-src]] |
| `src/queue-filter.js` | Defines queue filter constants, status mappings, and functions to match rows, count filters, and search rows. | [[doc/index/work-queue-src]] |
| `src/row-model.js` | It defines a work queue row model with validation, severity logic, and display row construction. | [[doc/index/work-queue-src]] |

## Section 5 — `test/`

| File | What it is for | Context |
|---|---|---|
| `test/list-paging.test.js` | It tests nextPageRequest and filterCountsFromIndex functions with various input scenarios and assertions. | [[doc/index/work-queue-test]] |
| `test/list-renderer.test.js` | A Node test file verifying HTML rendering functions for rows, dragability, and chip filters. | [[doc/index/work-queue-test]] |
| `test/list-view.test.js` | A Node.js test file defining tests for a list view component with stubs and assertions. | [[doc/index/work-queue-test]] |
| `test/adapter-contract.test.js` | A Node.js test file that drives a list-view module end-to-end with a stub adapter and verifies its five required functions. | [[doc/index/work-queue-test]] |
| `test/placeholder.test.js` | A Node.js test file that asserts one plus one equals two. | [[doc/index/work-queue-test]] |
| `test/queue-filter.test.js` | It tests queue-filter.js functions including FILTERS, kindOf, matchesFilter, countFilters, and searchRows. | [[doc/index/work-queue-test]] |
| `test/row-model.test.js` | It contains JavaScript tests for a row-model module with a mutant ledger header. | [[doc/index/work-queue-test]] |
| `test/stub-fixture.test.js` | The file tests that stub data has 2000 rows and its first page contains a collapsed feature with children and a red row. | [[doc/index/work-queue-test]] |
| `test/vendor.test.js` | A Node.js test file verifying a vendor script copies module files and a VERSION file into a target folder. | [[doc/index/work-queue-test]] |

## Section 6 — `test/fixtures/`

| File | What it is for | Context |
|---|---|---|
| `test/fixtures/stub-rows.js` | Generates 2000 stub rows with alternating kinds and severities for testing. | [[doc/index/work-queue-test-fixtures]] |
