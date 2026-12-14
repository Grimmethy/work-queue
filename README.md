# work-queue

One ranked work queue for every kind of task, built as a public module. So far it has the row model and the list view.

## Row model

`src/row-model.js` is a classic script (`WorkQueueRows` in a browser, `require` in node). It does no I/O.

- `buildRows({ rows, order })` takes the order file rows `{id, kind, parent, number, severity, reason, blocks}` in file order and returns `{ rows, note: { malformed } }`. Each display row is `{id, kind, parent, number, depth, severity, chip, reason, name, collapsed, hasChildren}`. `order` is optional: ranked feature ids.
- `severityOf(row)` returns `red`, `orange`, `yellow`, `muted` or `null`. A row's own `severity` wins (`none` means plain). Without one it reads `status` (`review`, `approved`, `waiting-merge` give `muted`), `critical`, `premium`, `blocksTopRanked`, `stageCannotComplete` and `blocks`.

## List view

`src/list-view.js` shows the rows as a phone-first list: filter buttons with counts, a page of rows at a time (50 unless the host says otherwise), parents that open and close, a Retry button on a failed fetch, and a Sort mode in which features (only) are dragged. Load `row-model.js`, `list-renderer.js`, `list-paging.js` and `list-view.js` as classic scripts, with `list-view.css`. `ListView.createListView({ root, pageLimit }, adapter).render()` draws it; the header of `list-view.js` names the adapter calls it uses.

## Host adapter contract

Placeholder. A host connects its own task sources to the queue through an adapter. The calls an adapter has to provide are not defined yet and will be written here.

## Tests

No build step and no dependencies.

```
node --test
npm run test:browser
```

`test:browser` taps and drags the list in a headless Chromium-based browser at 375 px against a local stub with 2000 rows. `BROWSER_BIN` names the browser and `SHOTS` a folder for screenshots.

## Licence

MIT, see [LICENSE](LICENSE).
