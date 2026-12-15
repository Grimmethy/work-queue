# work-queue

One ranked work queue for every kind of task, built as a public module. It has the row model, the list view and the contract a host supplies.

## Row model

`src/row-model.js` is a classic script (`WorkQueueRows` in a browser, `require` in node). It does no I/O.

- `buildRows({ rows, order })` takes the order file rows `{id, kind, parent, number, severity, reason, blocks}` in file order and returns `{ rows, note: { malformed, unmapped_kind } }`. Each display row is `{id, kind, parent, number, depth, severity, chip, reason, name, collapsed, hasChildren}`, plus `status` when the input row has one. The known kinds are `feature`, `fix`, `task`, `lane`, `hub` and `adhoc`. A row of any other kind is kept, counted in `unmapped_kind` and shown neutral (no colour, no chip). `order` is optional: ranked feature ids.
- `severityOf(row)` returns `red`, `orange`, `yellow`, `muted` or `null`. A row's own `severity` wins (`none` means plain). Without one it reads `status` (`review`, `approved`, `waiting-merge` give `muted`), `critical`, `premium`, `blocksTopRanked`, `stageCannotComplete` and `blocks`.

## Queue filters

`src/queue-filter.js` is a classic script (`WorkQueueFilter` in a browser, `require` in node). It does no I/O and draws nothing: a host draws its own filter buttons from it. The list view below offers the colour filters only.

- `FILTERS`: the eleven filter keys in button order: `pending`, `drafting`, `review`, `approved`, `blocked`, `needs-clarification`, `coordinating` (Hub Tasks), `awaiting-confirm`, `done`, `adhoc`, `fixes`.
- `kindOf(row)`: the row's kind, or `unknown`.
- `matchesFilter(row, filter)`: by the row's `status` (one status or a list) and kind. `queued` counts as pending and `waiting-merge` as done; a `hub` row is also a Hub Task, an `adhoc` row also Adhoc and a `fix` row also Fixes. No filter, or one the module does not know, matches every row.
- `countFilters(rows)`: `{ all, ...one count for every filter }`.
- `searchRows(rows, query)`: the rows that hold every word of the query in `id`, `name`, `title`, `reason`, `chip` or `number`.

## List view

`src/list-view.js` shows the rows as a phone-first list: filter buttons with counts, a page of rows at a time (50 unless the host says otherwise), parents that open and close, the host's buttons on each row, a Retry button on a failed fetch, and a Sort mode in which features (only) are dragged. Tapping a row's name opens it in the host. Tapping anywhere else on a row opens it too, except on a parent, where it shows or hides the items under it.

Load `row-model.js`, `list-renderer.js`, `list-paging.js` and `list-view.js` as classic scripts, in that order, with `list-view.css`. Then:

```js
const view = ListView.createListView({ root: element, pageLimit: 50 }, adapter);
view.render();   // draws the list; call it again on the host's own events to read the current filter afresh
```

`root` is an empty element in the host's page; `pageLimit` is optional. The list is redrawn only by `render()`, a tap or a drop. `render()` starts again from the first page of the filter on screen.

## Host adapter contract

A host connects its task sources to the list with one object of five functions. The list reads nothing else from the page: only its `root` element (and, for a drag, `root.ownerDocument.elementFromPoint`).

| Function | Takes | Returns |
|---|---|---|
| `fetchPage(filter, offset, limit)` | `filter`: `null` (all rows) or `'red'`, `'orange'`, `'yellow'`, `'muted'`; `offset`: integer from 0; `limit`: positive integer | `Page`, or a promise of it: `{ rows: Row[], counts: Counts }`. `rows` is the slice `offset` to `offset + limit` of the display rows that pass the filter, in list order |
| `fetchCounts()` | nothing | `Counts`, or a promise of it, read from a small index so that the filter buttons appear before the first page |
| `reorderFeatures(order)` | `order`: `string[]`, the ids of the features on screen, best first | nothing, or a promise. Features only: tasks and fixes are never in it |
| `rowActions(row)` | `row`: `Row` | `Action[]` at once (not a promise); `[]` for no buttons. Asked again at every redraw, so keep it cheap |
| `openRow(row)` | `row`: `Row` | nothing, or a promise |

Types:

- `Row`: `{ id: string, kind: 'feature' | 'fix' | 'task' | 'lane' | 'hub' | 'adhoc', parent: string | null, number: string, depth: 0 | 1, severity: 'red' | 'orange' | 'yellow' | 'muted' | null, chip: string | null, reason: string, name: string, collapsed: boolean, hasChildren: boolean, status?: string | string[] }`. This is what `WorkQueueRows.buildRows` returns. A host may add fields of its own; `rowActions` and `openRow` get a copy of the row with them.
- `Counts`: `{ all: integer, red?: integer, orange?: integer, yellow?: integer, muted?: integer }`, over the whole order file, not one page. A missing colour counts as 0. `WorkQueueListPaging.countsOf(rows)` makes it.
- `Action`: `{ label: string, run: function(row) }`. `run` may return a promise; its button stays disabled until that settles. The host calls `render()` when the action has changed the queue.

`order` holds only the features on screen, so a host must not save it as the whole ranking. The listed ids take, in their new order, the places those same ids held, and every other feature keeps its place:

```js
reorderFeatures: (order) => save(WorkQueueListPaging.mergeFeatureOrder(currentRanking, order))
```

What a person sees when something fails:

- A missing adapter function: `createListView` throws an error that names every missing one, shows the same text in `root`, and draws no list.
- `fetchCounts` or `fetchPage` throws, rejects or answers in another shape: a message with a Retry button; the rows already on screen stay.
- `reorderFeatures` throws or rejects: the old order comes back, with a message and Retry.
- `openRow` or an action's `run` throws or rejects: the row says so; tapping again tries again.
- `rowActions` throws or returns something that is not a list of actions: the row says some buttons are unavailable and keeps the usable ones.

## Releases and pinned copies

Each host keeps its own copy of the module in its own repository and updates it deliberately. Nothing is downloaded at run time and there is no build step.

The version is in the `VERSION` file (and `package.json`). A release is that version tagged `v<version>` on the main branch:

```
git tag -a v0.1.0 -m "work-queue 0.1.0"
git push origin v0.1.0
```

To make or update a host's copy, run the copy script from a checkout of the release:

```
git checkout v0.1.0
node scripts/vendor.js <host repository>/<folder for the copy>
```

It copies `row-model.js`, `list-renderer.js`, `list-paging.js`, `queue-filter.js`, `list-view.js`, `list-view.css` and `LICENSE` into the folder and writes `VERSION` there. Commit the folder in the host. If the copy fails, the script names the file and `VERSION` reads `(copy incomplete)`: fix the cause and run it again. A file that a later release no longer ships stays in the folder until someone removes it.

## Mounting in a host

The stylesheet's class names (`.row`, `.chip`, `.filter-chip` and the rest) have no prefix and it sets `box-sizing` for the whole page: check them against the host's own styles when mounting.

### The agent-manager dashboard: a core script on a page of the Queue group

1. `node scripts/vendor.js <agent-manager>/python/dashboard/static/js/work-queue`
2. In `python/dashboard/templates/index.html`, add the stylesheet and, after the other core scripts, the four scripts from `/static/js/work-queue/`.
3. Add a page to the Queue group of the sidebar. Its script is a core script of the dashboard: it holds the adapter (the dashboard's own data routes, row buttons and task panel), calls `createListView` on an empty element of the page, and calls `render()` when the page is opened and on the dashboard's queue events.

### Feature Forge: a script on its page

1. `node scripts/vendor.js <feature-forge>/web/work-queue`
2. In `web/index.html`, add `work-queue/list-view.css` and the four scripts `work-queue/*.js`.
3. Write the adapter on the page: `fetchPage` and `fetchCounts` answer with features only, `reorderFeatures` merges into the saved feature order, `rowActions` offers Feature Forge's buttons and `openRow` opens the entry. Call `render()` on the page's own events.

## Licence

MIT, see [LICENSE](LICENSE).
