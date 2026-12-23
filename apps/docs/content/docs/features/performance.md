# Performance

This page reports what was measured for `@joinbud/features`, what CI checks, and what costs time in use. The timings come from the raw file in [`benchmarks/features/results`](https://github.com/knoxpo/joinbud/tree/main/benchmarks/features/results). Machine: Apple M5 Max, darwin arm64. Runtime: Bun 1.4.5 (JavaScriptCore).

These are one machine's results. Use them to compare kinds of work, not as promises: rerun the command on the hardware that matters.

The result was recorded with the first version of the engine. The engine has changed since, and the file has not been recorded again.

## Evaluation

1,000 Boolean features, each with ten ordered rules that compare one text attribute. Only the last rule matches, so every decision tests all ten. Time per decision over 40 rounds:

| Work                                                          |  Median | 95th percentile |
| ------------------------------------------------------------- | ------: | --------------: |
| `isEnabled` in a scope that has already decided the feature   | 15.9 ns |         16.2 ns |
| `isEnabled` in a new scope, including a share of creating it  |  505 ns |          548 ns |
| comparison: a plain loop over the same rules, without a cache | 26.8 ns |         37.3 ns |

The loop returns a value and nothing else. It has no validation, denials, reasons or subscriptions. A repeated read takes 0.59 times as long as the loop, because the scope keeps its decision and the loop tests the rules again. A first decision takes longer than the loop.

## Configuration

The same 1,000 features and 10,000 rules. Time for the whole operation over 40 rounds:

| Work                                                                             |  Median | 95th percentile |
| -------------------------------------------------------------------------------- | ------: | --------------: |
| define the features, create an engine and apply the first configuration          | 7.93 ms |         8.56 ms |
| apply a new revision in which one policy changed, with 1,000 features subscribed | 8.04 ms |         8.78 ms |

Both include building the configuration object in JavaScript. They do not include loading it or parsing JSON text.

Command for both tables: `bun run bench:features`. It prints the figures and leaves the recorded file alone.

## Bundle size

A browser client that defines one Boolean feature and evaluates it, without configuration, may take at most 8 KiB (8,192 bytes) after minification and gzip. A test builds this client with Bun and fails above the limit. The same test checks that the code for percentage rollouts is absent, and that it is present in a client that uses `configured`. The size of that second client has no limit.

Command: `bun test packages/features/src/features.test.ts -t A-15`. It passes or fails and does not print the size.

## What CI checks

| Check                                                                                        | In CI |
| -------------------------------------------------------------------------------------------- | ----- |
| The 8 KiB limit                                                                              | yes   |
| Memory: after a warm-up, 40,000 more scopes, disposed after use, add less than 2 MiB of heap | yes   |
| The recorded file is unchanged, and its summary follows from its samples                     | yes   |
| The recorded file is within the time budgets below                                           | yes   |
| Two tests with very large definitions and documents finish within 2 seconds each             | yes   |
| The timings on this page, measured again with the current code                               | no    |

The budgets are provisional: a median of 1 µs for a repeated read, and a 95th percentile of 50 µs for a first decision and 100 ms for the first configuration.

CI does not run `bench:features`, and there is no limit on the ratio to the plain loop. The two tests with a time limit only catch work that grows much faster than its input. A change that makes evaluation somewhat slower therefore does not fail a build. Run the command before and after such a change on the same machine.

## What was not measured

- Node.js and browsers. All timings are from Bun.
- Percentage rollouts, nested conditions, prerequisites, exclusion groups, tenants and preferences.
- Many scopes that are subscribed at the same time. The benchmark subscribes one scope.
- `explain`, hydration, providers and loading of implementations.
- The framework bindings, the server package, the control plane and its console.
- Startup time, and the memory that an engine or a scope holds.
- Other feature flag libraries.

## What costs time

- **A scope decides a feature once.** It keeps the decision until the context, the time, a preference or a policy that the feature depends on changes. Read the same scope again instead of creating one for each check. On a server, that means one [scope per request](server.md#one-engine-one-scope-per-request).
- **Only the features you read are decided.** The members of an [exclusion group](definitions.md#exclusion-groups) are decided together, and [prerequisites](definitions.md#prerequisites) are decided with the feature that needs them.
- **`updateContext`, `refreshTime` and `replacePreferences` discard every decision of the scope.** Subscribed features are decided again at once, the others when they are read. `setPreference` affects only the feature, its group and the features that depend on them.
- **`apply` checks the whole document**, even if one policy changed. In the measurement above it took about as long as defining the features, creating the engine and applying the first configuration together. Afterwards only the affected features are decided again.
- **A different `expiresAtMs` affects every feature.** If each publication moves the [expiry](configuration.md#expiry), each one makes the scopes that follow the configuration decide all their features again.
- **Create the engine once per process.** Call `defineFeatures` at module level: definitions are checked when they are defined, and further engines from the same manifest reuse the result.
- **Leave out `configured` if a client has no configuration.** Targeting, rollouts and their validation then stay out of the bundle. See [Configuration](configuration.md#prepare-the-engine).
- **React reads every feature when `FeaturesProvider` first renders**, because it remembers the decisions of the first render. A scope decides all its features then. This is work for each definition, not for each component.
- **`projectFeatures` decides every public feature** unless you select some with `keys`.
- **`explain` evaluates again** to record its steps. Use it to diagnose, not on every read.
