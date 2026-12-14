// List view: wires the list renderer and paging helpers to a host-supplied adapter.
// Classic script with a dual-mode export: `ListView` in a browser, module.exports in node.
// Reads no page globals: the host supplies its root element, its page size and the adapter.
// No timers and no loops: the list changes only on render(), a tap, or a completed drop.
//
// Adapter (each call may return a value or a promise):
//   fetchIndex()                      every row of the list in rank order, small: {id, kind, severity}.
//   fetchPage(offset, limit)          that slice of the display rows (what WorkQueueRows.buildRows returns).
//   fetchPage(offset, limit, severity) the same slice taken from the rows of one severity only.
//   postOrder(featureIds)             save the order of ALL features, as listed by the index.
(function () {
  'use strict';

  var Renderer = typeof globalThis !== 'undefined' && globalThis.WorkQueueRenderer
    ? globalThis.WorkQueueRenderer
    : require('./list-renderer.js');
  var Paging = typeof globalThis !== 'undefined' && globalThis.WorkQueueListPaging
    ? globalThis.WorkQueueListPaging
    : require('./list-paging.js');

  var PAGE_SIZE = 50;
  var HANDLE_HTML = '<span class="drag-handle" data-drag-handle="1" aria-label="Drag to rank">&#8942;</span>';

  function attr(el, name) {
    return el && el.getAttribute ? el.getAttribute(name) : null;
  }

  // Calls the adapter so that a synchronous throw is a rejection like any other.
  function call(fn) {
    return new Promise(function (resolve) { resolve(fn()); });
  }

  // A reply that is not a list of rows is a failed fetch: the rows on screen stay.
  function list(value) {
    if (!Array.isArray(value)) throw new Error('adapter reply is not a list');
    return value;
  }

  // host: { root, pageLimit } -- root is the element to render into; pageLimit defaults to 50 rows.
  function createListView(host, adapter) {
    if (!host || !host.root) throw new Error('createListView: host.root is required');
    if (!adapter || typeof adapter.fetchIndex !== 'function' ||
        typeof adapter.fetchPage !== 'function' || typeof adapter.postOrder !== 'function') {
      throw new Error('createListView: adapter needs fetchIndex, fetchPage and postOrder');
    }
    var limit = host.pageLimit === undefined ? PAGE_SIZE : host.pageLimit;
    if (!(Number.isInteger(limit) && limit > 0)) {
      throw new Error('createListView: host.pageLimit must be a positive integer');
    }

    var state = {
      rows: [], total: 0, more: false,
      index: null, counts: { byKind: {}, bySeverity: {} },
      activeSeverity: null,   // the filter the rows on screen belong to
      wantedSeverity: null,   // the filter being loaded
      loading: null,          // null, 'list' (first page) or 'page' (next page)
      error: null,            // { message, where: 'top'|'bottom', retry }
      sorting: false
    };
    var seq = 0;        // a newer request makes older replies stale
    var dragging = null;

    function fetchRows(offset, severity) {
      return call(function () {
        return severity ? adapter.fetchPage(offset, limit, severity) : adapter.fetchPage(offset, limit);
      }).then(list);
    }

    function failedHtml() {
      return '<div class="list-status failed" role="alert">' + state.error.message +
        ' <button type="button" class="retry" data-action="retry">Retry</button></div>';
    }

    function topHtml() {
      var html = '';
      if (state.index) {
        var counts = Object.assign({}, state.counts.bySeverity);
        counts.none = state.index.length;
        var active = state.loading === 'list' ? state.wantedSeverity : state.activeSeverity;
        html += '<div class="list-tools"><button type="button" class="sort-toggle" data-action="sort" aria-pressed="' +
          state.sorting + '">Sort</button></div>' + Renderer.filterChipsHtml(counts, active || 'none');
      }
      if (state.loading === 'list') html += '<div class="list-status loading" role="status">Loading…</div>';
      else if (state.error && state.error.where === 'top') html += failedHtml();
      return html;
    }

    function bottomHtml() {
      if (state.loading === 'page') return '<div class="list-status loading" role="status">Loading more…</div>';
      if (state.error && state.error.where === 'bottom') return failedHtml();
      if (state.loading || !state.index) return '';
      if (state.error && !state.rows.length) return '';   // a failed first page is not an empty list
      if (state.more) {
        return '<div class="list-status idle">Showing first ' + state.rows.length + ' of ' + state.total +
          ' <button type="button" class="show-more" data-action="show-more">Show more</button></div>';
      }
      var end = state.sorting
        ? '<div class="sort-end" data-drop="end">Drop a feature here to rank it last</div>' : '';
      return end + '<div class="list-status idle">' +
        (state.total ? state.total + ' rows' : 'No rows in this view.') + '</div>';
    }

    // A parent starts from the row model's `collapsed` and keeps the tapped choice across repaints.
    var expanded = {};
    function isExpanded(row) {
      return Object.prototype.hasOwnProperty.call(expanded, row.id) ? expanded[row.id] : !row.collapsed;
    }
    // A filtered list shows every matching row; otherwise a child shows only while its parent is expanded.
    function isShown(row) {
      if (state.activeSeverity) return row.severity === state.activeSeverity;
      if (!row.parent) return true;
      var parent = findRow(row.parent);
      return !parent || isExpanded(parent);
    }

    // Only feature rows get a drag handle, and only in Sort mode.
    function rowsHtml() {
      return state.rows.filter(isShown).map(function (row) {
        var view = row;
        if (row.hasChildren) {
          view = Object.assign({}, row, state.activeSeverity
            ? { hasChildren: false, collapsed: false }
            : { collapsed: !isExpanded(row) });
        }
        var html = Renderer.rowHtml(view);
        if (!state.sorting || !Renderer.dragable(row)) return html;
        return html.replace(/<\/div>$/, HANDLE_HTML + '</div>');
      }).join('');
    }

    function paint() {
      host.root.innerHTML = topHtml() + '<div class="list-rows' + (state.sorting ? ' sorting' : '') + '">' +
        rowsHtml() + '</div>' + bottomHtml();
    }

    // Loads the index and the first page of one filter. On failure the previous rows stay on screen.
    function load(severity) {
      var mine = ++seq;
      state.loading = 'list';
      state.wantedSeverity = severity;
      state.error = null;
      paint();
      var index = call(function () { return adapter.fetchIndex(); }).then(list);
      // The filter buttons appear as soon as the small index is here, without waiting for the page.
      index.then(function (entries) {
        if (mine !== seq || state.loading !== 'list') return;
        state.index = entries;
        state.counts = Paging.filterCountsFromIndex(entries);
        paint();
      }, function () {});
      return Promise.all([index, fetchRows(0, severity)]).then(function (replies) {
        if (mine !== seq) return;
        state.index = replies[0];
        state.counts = Paging.filterCountsFromIndex(replies[0]);
        state.rows = replies[1];
        state.activeSeverity = severity;
        state.total = severity ? (state.counts.bySeverity[severity] || 0) : replies[0].length;
        state.more = state.rows.length > 0 && state.rows.length < state.total;
        state.loading = null;
        paint();
      }, function () {
        if (mine !== seq) return;
        state.loading = null;
        state.error = { message: 'Could not load the list.', where: 'top', retry: function () { return load(severity); } };
        paint();
      });
    }

    function fetchNextPage() {
      if (state.loading || !state.more) return Promise.resolve();
      var mine = ++seq;
      state.loading = 'page';
      state.error = null;
      paint();
      return fetchRows(state.rows.length, state.activeSeverity).then(function (rows) {
        if (mine !== seq) return;
        state.rows = state.rows.concat(rows);
        state.more = rows.length > 0 && state.rows.length < state.total;
        state.loading = null;
        paint();
      }, function () {
        if (mine !== seq) return;
        state.loading = null;
        state.error = { message: 'Could not load more rows.', where: 'bottom', retry: fetchNextPage };
        paint();
      });
    }

    function findRow(id) {
      for (var i = 0; i < state.rows.length; i++) {
        if (state.rows[i].id === id) return state.rows[i];
      }
      return null;
    }

    // The number a "BLOCKS 2.3" chip points at, or null.
    function blockedNumber(row) {
      var match = /^BLOCKS #?(\S+)$/.exec(row.chip || '');
      return match ? match[1] : null;
    }

    // A feature moves with its children and with the blocking fixes that sit directly above it.
    function blockOf(rows, feature) {
      var at = rows.indexOf(feature);
      var start = at;
      var own = String(feature.number);
      var blocksIt = function (row) {
        var n = row && row.kind === 'fix' && !row.parent ? blockedNumber(row) : null;
        return n !== null && (n === own || n.indexOf(own + '.') === 0);
      };
      for (; start > 0 && blocksIt(rows[start - 1]); start -= 1);
      return rows.slice(start, at + 1).concat(rows.filter(function (r) { return r.parent === feature.id; }));
    }

    // Top-level numbers stay with their places; children and "BLOCKS" chips follow their row.
    function renumber(rows, before) {
      var slots = before.filter(function (r) { return !r.parent; }).map(function (r) { return r.number; });
      var moved = {};
      var tops = {};
      var next = 0;
      var out = rows.map(function (row) {
        if (row.parent) return row;
        var number = slots[next++];
        moved[row.number] = number;
        tops[row.id] = number;
        return Object.assign({}, row, { number: number });
      });
      out = out.map(function (row) {
        if (!row.parent || tops[row.parent] === undefined) return row;
        var dot = String(row.number).indexOf('.');
        if (dot < 0) return row;
        var number = tops[row.parent] + String(row.number).slice(dot);
        moved[row.number] = number;
        return Object.assign({}, row, { number: number });
      });
      return out.map(function (row) {
        var n = blockedNumber(row);
        if (n === null || moved[n] === undefined) return row;
        return Object.assign({}, row, { chip: row.chip.slice(0, row.chip.length - n.length) + moved[n] });
      });
    }

    // Moves ids so that `source` sits just before `target`, or last when `target` is null.
    function moveId(ids, source, target) {
      var out = ids.filter(function (id) { return id !== source; });
      out.splice(target === null ? out.length : out.indexOf(target), 0, source);
      return out;
    }

    // Moves the dragged feature to just before the target feature (targetId null: to the end).
    // Returns false (and calls nothing) unless both rows are features.
    function drop(sourceId, targetId) {
      var source = findRow(sourceId);
      var target = targetId === null ? null : findRow(targetId);
      if (!source || sourceId === targetId || !Renderer.dragable(source)) return false;
      if (targetId !== null && (!target || !Renderer.dragable(target))) return false;

      // The order sent covers every feature of the index, not only the loaded page, so no rank is lost.
      var known = (state.index || []).filter(Renderer.dragable).map(function (r) { return r.id; });
      if (known.indexOf(sourceId) < 0 || (targetId !== null && known.indexOf(targetId) < 0)) {
        known = state.rows.filter(Renderer.dragable).map(function (r) { return r.id; });
      }
      var ids = moveId(known, sourceId, targetId);

      var previous = { rows: state.rows, index: state.index };
      var block = blockOf(state.rows, source);
      var rest = state.rows.filter(function (r) { return block.indexOf(r) < 0; });
      var at = target ? rest.indexOf(blockOf(state.rows, target)[0]) : rest.length;
      rest.splice.apply(rest, [at, 0].concat(block));
      state.rows = renumber(rest, state.rows);
      if (state.index) {
        var byId = {};
        state.index.forEach(function (r) { byId[r.id] = r; });
        var next = 0;
        state.index = state.index.map(function (r) {
          return Renderer.dragable(r) && ids.indexOf(r.id) >= 0 ? byId[ids[next++]] : r;
        });
      }
      state.error = null;
      paint();

      // The new order is sent at once; a rejected save restores the previous order.
      return new Promise(function (resolve) { resolve(adapter.postOrder(ids.slice())); })
        .then(null, function () {
          state.rows = previous.rows;
          state.index = previous.index;
          state.error = { message: 'Could not save the new order.', where: 'top',
                          retry: function () { state.error = null; return drop(sourceId, targetId); } };
          paint();
        });
    }

    // The closest element, from `el` up to the root, that carries the attribute.
    function closest(el, name) {
      for (var n = el; n && n !== host.root; n = n.parentNode) {
        if (attr(n, name) !== null) return n;
      }
      return null;
    }

    function rowIdOf(el) {
      return attr(closest(el, 'data-id'), 'data-id');
    }

    host.root.addEventListener('pointerdown', function (e) {
      dragging = attr(e.target, 'data-drag-handle') ? rowIdOf(e.target) : null;
    });
    host.root.addEventListener('pointercancel', function () { dragging = null; });
    // The release point decides the drop target: a touch keeps delivering pointerup to the element it started on.
    host.root.addEventListener('pointerup', function (e) {
      var from = dragging;
      dragging = null;
      var doc = host.root.ownerDocument;
      if (!from || !doc || typeof doc.elementFromPoint !== 'function') return;
      var under = doc.elementFromPoint(e.clientX, e.clientY);
      if (closest(under, 'data-drop')) { drop(from, null); return; }
      var to = rowIdOf(under);
      if (to) drop(from, to);
    });
    host.root.addEventListener('click', function (e) {
      if (attr(e.target, 'data-drag-handle')) return;
      var control = closest(e.target, 'data-action');
      var action = attr(control, 'data-action');
      if (action === 'retry') { if (state.error) state.error.retry(); return; }
      if (action === 'show-more') { fetchNextPage(); return; }
      if (action === 'sort') {
        state.sorting = !state.sorting;
        // Sorting is over the whole ranking, so it leaves a severity filter.
        if (state.sorting && (state.loading === 'list' ? state.wantedSeverity : state.activeSeverity)) load(null);
        else paint();
        return;
      }
      var chip = closest(e.target, 'data-severity');
      if (chip) {
        var severity = attr(chip, 'data-severity');
        state.sorting = false;
        load(severity === 'none' ? null : severity);
        return;
      }
      var row = findRow(rowIdOf(e.target));
      if (!row || !row.hasChildren || state.activeSeverity) return;
      expanded[row.id] = !isExpanded(row);
      paint();
    });

    return { render: function () { return load(null); }, drop: drop };
  }

  var api = { createListView: createListView };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.ListView = api;
})();
