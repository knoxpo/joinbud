# Devtools and explaining updates

When a value is wrong or updates too often, you need to see the graph: what a value reads, who reads it, and what changed before it did. `@joinbud/delta/devtools` answers those questions at run time, and `joinbud delta explain` finds common mistakes before the code runs.

The devtools module is loaded only when imported, so production bundles that do not import it pay nothing. The example is [Inspecting the graph](/docs/examples/delta-devtools).

## Naming nodes

[`label(signal, name)`](/docs/api/delta/devtools/label) gives a signal a name for `graph`, `trace` and `whyUpdated`, and returns the same signal. Without one, a computed is named after its function and a source is `signal#<n>`. Name the values you expect to debug.

## Inspecting one node

[`inspect(signal)`](/docs/api/delta/devtools/inspect) reports a signal's place in the graph right now, without evaluating it or subscribing to it:

| Field          | Means                                                                    |
| -------------- | ------------------------------------------------------------------------ |
| `kind`         | `'signal'` or `'computed'`                                               |
| `version`      | How many times its value has changed                                     |
| `subscribers`  | Direct readers that are observed: computed values, listeners and effects |
| `dependencies` | Signals read by its last evaluation                                      |
| `observed`     | Whether anything is subscribed to it, directly or through other nodes    |
| `stale`        | A computed that will check its inputs on its next read                   |
| `failed`       | A computed whose last evaluation threw                                   |

## Walking the graph

[`graph(roots, limit?)`](/docs/api/delta/devtools/graph) returns every node connected to `roots`, upstream and downstream, as plain data: an `id`, a `kind` (`signal`, `computed`, `listener` or `effect`), a `version`, and the ids of its `dependencies` and `subscribers`. It reads edges only. Delta keeps no registry of all nodes, because that would cost on every signal created, so a graph is always found from where you start.

::example delta-devtools#inspect

## Explaining updates

[`whyUpdated(signal, report)`](/docs/api/delta/devtools/whyUpdated) calls `report` after each change of the signal with the upstream nodes that changed since the previous one: sources first, then the computed values between them and the target. A node that the signal did not read before this change is listed too. Use it when a component re-renders and you do not know why.

[`trace(signal, label, options?)`](/docs/api/delta/devtools/trace) records each change into a bounded log, `limit` entries long (100 by default), oldest dropped first. It keeps values only with `values: true`, so sensitive data is not retained by accident.

Both subscribe, which keeps the signal observed until you call their stop function. `whyUpdated` walks the upstream graph on every change, so use it in development.

::example delta-devtools#why

::demo delta-why Change an input and see why total updated. The report names the changed signals and the computed values between them and total, and discount appears only while total reads it.

## `joinbud delta explain`

The JoinBud command line checks Delta code statically:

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

It also explains each `computed`: `static, reads a, b`, or `dynamic:` with the reason, such as a conditional read. The command fails when it finds an error, so it can run before a commit. Only calls that resolve to a real `@joinbud/delta` import count.
