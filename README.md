# work-queue

One ranked work queue for every kind of task, built as a public module. So far it has the row model; there is no renderer yet.

## Row model

`src/row-model.js` is a classic script (`WorkQueueRows` in a browser, `require` in node). It does no I/O.

- `buildRows({ rows, order })` takes the order file rows `{id, kind, parent, number, severity, reason, blocks}` in file order and returns `{ rows, note: { malformed } }`. Each display row is `{id, kind, parent, number, depth, severity, chip, reason, collapsed}`. `order` is optional: ranked feature ids.
- `severityOf(row)` returns `red`, `orange`, `yellow`, `muted` or `null`. A row's own `severity` wins (`none` means plain). Without one it reads `status` (`review`, `approved`, `waiting-merge` give `muted`), `critical`, `premium`, `blocksTopRanked`, `stageCannotComplete` and `blocks`.

## Host adapter contract

Placeholder. A host connects its own task sources to the queue through an adapter. The calls an adapter has to provide are not defined yet and will be written here.

## Tests

No build step and no dependencies.

```
node --test
```

## Licence

MIT, see [LICENSE](LICENSE).
