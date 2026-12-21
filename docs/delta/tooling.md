# Tooling

## `joinbud delta explain`

```sh
joinbud delta explain src/invoice.ts
joinbud delta explain --json src/**/*.ts
```

| Code      | Level   | Finds                                                                |
| --------- | ------- | -------------------------------------------------------------------- |
| DELTA-001 | error   | A collection operator created inside `computed`, `effect` or `watch` |
| DELTA-002 | warning | A selector that reads a signal                                       |
| DELTA-003 | error   | An `async` computed                                                  |
| DELTA-004 | error   | A signal write inside a computed                                     |

Each `computed` is also explained: `static, reads a, b`, or `dynamic:` with the reason (a conditional read, an unknown call). The command fails when there is an error, so it can run before a commit. Only calls that resolve to a real `@joinbud/delta` import are considered.

No code is generated. A compiled form of static computeds was measured at 1.08–1.47× the runtime and was not worth a build step ([ADR-32](../decisions/ADR-32-delta-native-tooling.md)).

## Devtools

```ts
import { graph, inspect, label, trace, whyUpdated } from '@joinbud/delta/devtools';

label(subtotal, 'subtotal');
inspect(total); // kind, change count, subscribers, stale, failed
graph([total]); // every node connected to `total`, as plain data
whyUpdated(total, (reason) => console.log(reason.changed)); // ['quantity', 'subtotal']
trace(total, 'total', { limit: 50 });
```

Nothing here is loaded unless it is imported, and none of it evaluates or subscribes unless it says so (`trace` and `whyUpdated` subscribe until stopped). Values are kept in a trace only with `{ values: true }`.
