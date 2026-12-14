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

    var state = { rows: [], total: 0, more: false, status: 'idle', message: '' };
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
      var text = state.more
        ? 'Showing first ' + state.rows.length + ' of ' + state.total
        : state.total + ' rows';
      return '<div class="list-status idle">' + text + '</div>';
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
      return state.rows.filter(isShown).map(function (row) {
        var view = row.hasChildren ? Object.assign({}, row, { collapsed: !isExpanded(row) }) : row;
        var html = Renderer.rowHtml(view);
        if (!Renderer.dragable(row)) return html;
        return html.replace(/<\/div>$/, HANDLE_HTML + '</div>');
      }).join('');
    }

    function paint() {
      host.root.innerHTML = statusHtml() + '<div class="list-rows">' + rowsHtml() + '</div>';
    }

    // Loads the index and the first page. On failure the previous rows stay on screen.
    function refresh() {
      var mine = ++seq;
      state.status = 'loading';
      paint();
      return Promise.resolve()
        .then(function () { return adapter.fetchIndex(); })
        .then(function (index) {
          var total = Array.isArray(index) ? index.length : 0;
          return Promise.resolve(adapter.fetchPage(0, limit)).then(function (rows) {
            return {
              total: total,
              more: Paging.nextPageRequest({ offset: 0, limit: limit }, total).limit > 0,
              rows: Array.isArray(rows) ? rows : []
            };
          });
        })
        .then(function (result) {
          if (mine !== seq) return;
          state.rows = result.rows;
          state.total = result.total;
          state.more = result.more;
          state.status = 'idle';
          state.message = '';
          paint();
        }, function () {
          if (mine !== seq) return;
          state.status = 'failed';
          state.message = 'Could not load the list.';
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
    host.root.addEventListener('pointerup', function (e) {
      var from = dragging;
      dragging = null;
      var to = rowIdOf(e.target);
      if (from && to) drop(from, to);
    });
    host.root.addEventListener('click', function (e) {
      if (attr(e.target, 'data-action') === 'retry') { refresh(); return; }
      if (attr(e.target, 'data-drag-handle')) return;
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
