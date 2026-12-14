// List renderer: pure HTML builders for the unified list view.
// Classic script with a dual-mode export: globals in a browser, module.exports in node.
(function () {
  'use strict';

  var WorkQueueRows = typeof globalThis !== 'undefined' && globalThis.WorkQueueRows
    ? globalThis.WorkQueueRows
    : require('./row-model.js');

  var chipFor = WorkQueueRows.chipFor;
  var severityOf = WorkQueueRows.severityOf;

  // Escape text for safe insertion into HTML text or a quoted attribute.
  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Render a filter chip (severity key) as an HTML span.
  function chipHtml(key, label, count, active) {
    var cls = 'filter-chip' + (key === active ? ' active' : '') + (count === 0 ? ' empty' : '');
    return '<span class="' + cls + '" data-severity="' + key + '">' + label + ' <span class="count">' + count + '</span></span>';
  }

  // counts: { red: N, orange: N, yellow: N, muted: N, none: N }
  // active: current active filter severity key or null
  function filterChipsHtml(counts, active) {
    var keys = ['none', 'red', 'orange', 'yellow', 'muted'];
    var labels = { none: 'All', red: 'Critical', orange: 'Blocking', yellow: 'Friction', muted: 'In Review' };
    var html = '<div class="filter-chips">';
    keys.forEach(function (key) {
      html += chipHtml(key, labels[key], counts[key] || 0, active);
    });
    html += '</div>';
    return html;
  }

  // Render a single display row as HTML.
  // row: { id, kind, parent, number, depth, severity, chip, reason, collapsed }
  // Uses severityOf and chipFor from WorkQueueRows to compute values if not provided.
  function rowHtml(row) {
    var severity = row.severity !== undefined ? row.severity : severityOf(row);
    var chip = row.chip !== undefined ? row.chip : chipFor(severity, row, null);
    var severityClass = severity ? ' severity-' + severity : '';
    var collapsedClass = row.collapsed ? ' collapsed' : '';
    var draggableClass = row.kind === 'feature' ? ' draggable' : '';
    var name = typeof row.name === 'string' ? row.name : '';
    var html = '<div class="row' + severityClass + collapsedClass + draggableClass + '" data-id="' + escapeHtml(row.id) + '" data-kind="' + row.kind + '" data-depth="' + row.depth + '">';
    html += '<span class="row-number">' + escapeHtml(row.number) + '</span>';
    if (name) {
      html += '<span class="row-name">' + escapeHtml(name) + '</span>';
    }
    if (chip) {
      html += '<span class="chip">' + escapeHtml(chip) + '</span>';
    }
    html += '</div>';
    return html;
  }

  // Render children of a parent row, if expanded.
  // parent: { id, kind, parent, number, depth, severity, chip, reason, collapsed }
  // expandState: { [parentId]: boolean } mapping parent id to expanded state
  function childrenHtml(parent, expandState) {
    if (!expandState || !expandState[parent.id]) {
      return '';
    }
    // In a real implementation, this would fetch children from the data store.
    // For now, return a placeholder indicating the expand/collapse toggle.
    return '<div class="children-container" data-parent-id="' + parent.id + '"></div>';
  }

  // Check if a row is draggable (only features).
  function dragable(row) {
    return !!(row && row.kind === 'feature');
  }

  var api = { filterChipsHtml: filterChipsHtml, rowHtml: rowHtml, childrenHtml: childrenHtml, dragable: dragable };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.WorkQueueRenderer = api;
})();
