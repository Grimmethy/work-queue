# work-queue: src/

<!-- wiki-index:start -->
Back to the [[doc/index/work-queue|repo map]].

## list

- `src/list-paging.js` -- It defines four synchronous functions for list paging, filter counts, severity counts, and feature order merging.
- `src/list-renderer.js` -- Pure HTML builders for a unified list view with dual-mode export for browser globals and Node modules.
- `src/list-view.css` -- A CSS file defining styles for a work-queue list layout at 375 px viewport width.
- `src/list-view.js` -- A JavaScript module defining a list view that wires a renderer and paging helpers to a host-supplied adapter.

## other

- `src/queue-filter.js` -- Defines queue filter constants, status mappings, and functions to match rows, count filters, and search rows.
- `src/row-model.js` -- It defines a work queue row model with validation, severity logic, and display row construction.
<!-- wiki-index:end -->
