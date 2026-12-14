// List view: wires the list renderer and paging helpers to a host-supplied adapter.
// Classic script with a dual-mode export: `ListView` in a browser, module.exports in node.
// Reads no page globals: the host supplies its root element, its page limit and the adapter.
// No timers and no loops: the list refreshes only on render(), the Retry button, or a completed drop.
(function () {
  'use strict';

  var Renderer = typeof globalThis !== 'undefined' && globalThis.WorkQueueRenderer
    ? globalThis.WorkQueueRenderer
    : require('./list-renderer.js');
  var Paging = typeof globalThis !== 'undefined' && globalThis.WorkQueueListPaging
    ? globalThis.WorkQueueListPaging
    : require('./list-paging.js');

  var HANDLE_HTML = '<span class="drag-handle" data-drag-handle="1">&#8942;</span>';

  function attr(el, name) {
    return el && el.getAttribute ? el.getAttribute(name) : null;
  }

  // host: { root, pageLimit } -- root is the element to render into; pageLimit is the host's page size.
  // adapter: { fetchIndex(), fetchPage(offset, limit), postOrder(ids) }; each may return a promise.
  function createListView(host, adapter) {
    if (!host || !host.root) throw new Error('createListView: host.root is required');
    if (!adapter || typeof adapter.fetchIndex !== 'function' ||
        typeof adapter.fetchPage !== 'function' || typeof adapter.postOrder !== 'function') {
      throw new Error('createListView: adapter needs fetchIndex, fetchPage and postOrder');
    }
    var limit = host.pageLimit;
    if (!(Number.isInteger(limit) && limit > 0)) {
      throw new Error('createListView: host.pageLimit must be a positive integer');
    }

    var state = { rows: [], total: 0, more: false, status: 'idle', message: '',
                  index: [], counts: { byKind: {}, bySeverity: {} }, activeSeverity: null };
    var seq = 0;        // a newer refresh makes older replies stale
    var dragging = null;

    function statusHtml() {
      if (state.status === 'loading') {
        return '<div class="list-status loading" role="status">Loading\u2026</div>';
      }
      if (state.status === 'failed') {
        return '<div class="list-status failed" role="alert">' + state.message +
          ' <button type="button" class="retry" data-action="retry">Retry</button></div>';
      }
      if (state.more) {
        return '<div class="list-status idle">' +
          'Showing first ' + state.rows.length + ' of ' + state.total +
          ' <button type="button" class="show-more" data-action="show-more">Show more</button></div>';
      }
      return '<div class="list-status idle">' + state.total + ' rows</div>';
    }

    function chipsHtml() {
      if (state.status === 'loading' || state.status === 'failed') return '';
      var displayCounts = Object.assign({}, state.counts.bySeverity);
      displayCounts['none'] = state.total;
      return Renderer.filterChipsHtml(displayCounts, state.activeSeverity);
    }

    // A parent starts from the row model's `collapsed` and keeps the tapped choice across repaints.
    var expanded = {};
    function isExpanded(row) {
      return Object.prototype.hasOwnProperty.call(expanded, row.id) ? expanded[row.id] : !row.collapsed;
    }
    // A child row is shown only while its parent is expanded.
    function isShown(row) {
      if (!row.parent) return true;
      var parent = findRow(row.parent);
      return !parent || isExpanded(parent);
    }

    // Only feature rows get a drag handle; tasks and fixes render exactly as the renderer builds them.
    function rowsHtml() {
      return state.rows.filter(isShown).filter(function (row) {
        return !state.activeSeverity || row.severity === state.activeSeverity;
      }).map(function (row) {
        var view = row.hasChildren ? Object.assign({}, row, { collapsed: !isExpanded(row) }) : row;
        var html = Renderer.rowHtml(view);
        if (!Renderer.dragable(row)) return html;
        return html.replace(/<\/div>$/, HANDLE_HTML + '</div>');
      }).join('');
    }

    function paint() {
      host.root.innerHTML = chipsHtml() + statusHtml() + '<div class="list-rows">' + rowsHtml() + '</div>';
    }

    // Loads the index and the first page. On failure the previous rows stay on screen.
    function refresh() {
      var mine = ++seq;
      state.status = 'loading';
      state.activeSeverity = null;
      paint();
      return Promise.resolve()
        .then(function () { return adapter.fetchIndex(); })
        .then(function (index) {
          var total = Array.isArray(index) ? index.length : 0;
          return Promise.resolve(adapter.fetchPage(0, limit)).then(function (rows) {
            return {
              total: total,
              more: Paging.nextPageRequest({ offset: 0, limit: limit }, total).limit > 0,
              rows: Array.isArray(rows) ? rows : [],
              index: index
            };
          });
        })
        .then(function (result) {
          if (mine !== seq) return;
          state.rows = result.rows;
          state.total = result.total;
          state.more = result.more;
          state.index = result.index;
          state.counts = Paging.filterCountsFromIndex(result.index);
          state.status = 'idle';
          state.message = '';
          paint();
        }, function () {
          if (mine !== seq) return;
          state.status = 'failed';
          state.message = 'Could not load the list.';
          state.failedAction = 'refresh';
          paint();
        });
    }

    function fetchNextPage() {
      if (state.rows.length >= state.total) return Promise.resolve();
      var next = { offset: state.rows.length, limit: limit };
      state.status = 'loading';
      paint();
      return Promise.resolve()
        .then(function () { return adapter.fetchPage(next.offset, next.limit); })
        .then(function (rows) {
          var appended = Array.isArray(rows) ? rows : [];
          state.rows = state.rows.concat(appended);
          state.more = state.rows.length < state.total;
          state.status = 'idle';
          state.failedAction = null;
          paint();
        }, function () {
          // The rows already shown stay; Retry asks for the same page again.
          state.status = 'failed';
          state.message = 'Could not load more rows.';
          state.failedAction = 'more';
          paint();
        });
    }

    function findRow(id) {
      for (var i = 0; i < state.rows.length; i++) {
        if (state.rows[i].id === id) return state.rows[i];
      }
      return null;
    }

    // Moves the dragged feature to just before the target feature. Non-feature rows keep their slots.
    // Returns false (and calls nothing) unless both rows are features.
    function drop(sourceId, targetId) {
      var source = findRow(sourceId);
      var target = findRow(targetId);
      if (!source || !target || sourceId === targetId) return false;
      if (!Renderer.dragable(source) || !Renderer.dragable(target)) return false;

      var ids = state.rows.filter(Renderer.dragable).map(function (r) { return r.id; });
      ids.splice(ids.indexOf(sourceId), 1);
      ids.splice(ids.indexOf(targetId), 0, sourceId);

      var previous = state.rows;
      var byId = {};
      state.rows.forEach(function (r) { byId[r.id] = r; });
      var queue = ids.slice();
      state.rows = state.rows.map(function (row) {
        return Renderer.dragable(row) ? byId[queue.shift()] : row;
      });
      paint();

      // The new order is sent synchronously; a rejected save restores the previous order.
      return new Promise(function (resolve) { resolve(adapter.postOrder(ids.slice())); })
        .then(null, function () {
          state.rows = previous;
          state.status = 'failed';
          state.message = 'Could not save the new order.';
          state.failedAction = 'drop';
          paint();
        });
    }

    function rowIdOf(el) {
      for (var n = el; n && n !== host.root; n = n.parentNode) {
        var id = attr(n, 'data-id');
        if (id) return id;
      }
      return null;
    }

    host.root.addEventListener('pointerdown', function (e) {
      if (attr(e.target, 'data-drag-handle')) dragging = rowIdOf(e.target);
    });
    // The release point decides the drop target: a touch keeps delivering pointerup to the element it started on.
    function rowUnderPoint(e) {
      var doc = host.root.ownerDocument;
      if (!doc || typeof doc.elementFromPoint !== 'function') return null;
      return rowIdOf(doc.elementFromPoint(e.clientX, e.clientY));
    }
    host.root.addEventListener('pointerup', function (e) {
      var from = dragging;
      dragging = null;
      var to = rowUnderPoint(e);
      if (from && to) drop(from, to);
    });
    host.root.addEventListener('click', function (e) {
      if (attr(e.target, 'data-action') === 'retry') { if (state.failedAction === 'more') fetchNextPage(); else refresh(); return; }
      if (attr(e.target, 'data-action') === 'show-more') { fetchNextPage(); return; }
      if (attr(e.target, 'data-drag-handle')) return;
      var chip = null;
      for (var c = e.target; c && c !== host.root; c = c.parentNode) {
        if (attr(c, 'data-severity') !== null) { chip = c; break; }
      }
      if (chip) {
        var severity = attr(chip, 'data-severity');
        state.activeSeverity = severity === 'none' ? null : severity;
        paint();
        return;
      }
      var row = findRow(rowIdOf(e.target));
      if (!row || !row.hasChildren) return;
      expanded[row.id] = !isExpanded(row);
      paint();
    });

    return { render: refresh, drop: drop };
  }

  var api = { createListView: createListView };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.ListView = api;
})();
