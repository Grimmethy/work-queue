// Paging and index-count helpers for the unified list. Pure and synchronous: no I/O, no clock, no state.
// Classic script with a dual-mode export: `WorkQueueListPaging` in a browser, module.exports in node.
(function () {
  'use strict';

  // Compute the next page request given the current offset/limit and the total row count.
  //   offset   - zero-based index of the first row on the current page (defaults to 0).
  //   limit    - number of rows per page (defaults to 50).
  //   total    - total number of rows in the data set.
  // Returns { offset, limit } for the next request. When the current page is the last one,
  // returns { offset: <last-start>, limit: 0 } so the caller knows there is nothing more to fetch.
  function nextPageRequest(page, total) {
    var offset = (page && typeof page.offset !== 'undefined') ? page.offset : 0;
    var limit = (page && typeof page.limit !== 'undefined') ? page.limit : 50;
    var end = offset + limit;
    if (end >= total) {
      return { offset: offset, limit: 0 };
    }
    return { offset: end, limit: limit };
  }

  // Tally an index of rows by kind and severity so filter buttons can render before the first page arrives.
  //   indexRows - array of row objects, each with at least `kind` and `severity` fields.
  // Returns { byKind: { [kind]: count }, bySeverity: { [severity]: count } }.
  // Empty input returns { byKind: {}, bySeverity: {} }.
  // Rows missing `kind` or `severity` are tallied under the key 'undefined'.
  function filterCountsFromIndex(indexRows) {
    var byKind = {};
    var bySeverity = {};
    var rows = Array.isArray(indexRows) ? indexRows : [];
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var kind = row && typeof row === 'object' ? row.kind : undefined;
      var severity = row && typeof row === 'object' ? row.severity : undefined;
      byKind[kind] = (byKind[kind] || 0) + 1;
      bySeverity[severity] = (bySeverity[severity] || 0) + 1;
    }
    return { byKind: byKind, bySeverity: bySeverity };
  }

  var api = { nextPageRequest: nextPageRequest, filterCountsFromIndex: filterCountsFromIndex };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.WorkQueueListPaging = api;
})();
