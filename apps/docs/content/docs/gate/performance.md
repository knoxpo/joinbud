# Performance

This page reports what was measured for `@joinbud/gate`, alone and next to the SDKs of four other products, what CI checks, and what costs time in use. The timings come from the raw files in [`benchmarks/gate/results`](https://github.com/knoxpo/joinbud/tree/main/benchmarks/gate/results). Machine: Apple M5 Max, darwin arm64.

These are one machine's results. Use them to compare kinds of work, not as promises: rerun the command on the hardware that matters.

## Evaluation

This section and the next were recorded with the first version of the engine, on Bun 1.4.5 (JavaScriptCore). The engine has changed since, and that file has not been recorded again. For the current engine, see [Next to other SDKs](#next-to-other-sdks).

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

Command for both tables: `bun benchmarks/gate/evaluate.ts`. It prints the figures and leaves the recorded file alone.

## Next to other SDKs

The same work in Gate and in the server SDKs of the products on the [comparison page](compared.md), measured on December 23, 2026. Each SDK decides locally, from data in memory, without an account, a server or a network. Gate loses some of these rows, and they are all here.

| Product      | Package                         | Version |
| ------------ | ------------------------------- | ------- |
| JoinBud Gate | `@joinbud/gate`                 | 0.4.0   |
| GrowthBook   | `@growthbook/growthbook`        | 2.2.0   |
| Unleash      | `unleash-client`                | 6.12.2  |
| Flagsmith    | `@flagsmith/nodejs`             | 9.5.0   |
| LaunchDarkly | `@launchdarkly/node-server-sdk` | 9.18.1  |

Median time on Node.js 24.17.0. Lower is better:

| Work                                         |     Gate | GrowthBook |  Unleash | Flagsmith | LaunchDarkly |
| -------------------------------------------- | -------: | ---------: | -------: | --------: | -----------: |
| Boolean flag, same user again                | 0.016 µs |    0.22 µs | 0.063 µs | 0.0045 µs |      0.23 µs |
| Ten rules, same user again                   | 0.019 µs |     2.2 µs |  0.68 µs | 0.0061 µs |      0.71 µs |
| Boolean flag, new user                       |   2.3 µs |    0.21 µs | 0.080 µs |    4.2 µs |      0.26 µs |
| Ten rules, new user                          |   2.5 µs |     2.1 µs |  0.74 µs |    4.2 µs |      0.75 µs |
| 50% rollout, new user                        |   2.4 µs |    0.45 µs |  0.22 µs |    4.2 µs |      0.71 µs |
| 1,000 flags of ten rules, new user           |  0.53 ms |     2.3 ms |  0.74 ms |   0.60 ms |      0.83 ms |
| Take in a configuration of those 1,000 flags |    13 ms |     1.6 ms |   3.1 ms |    6.2 ms |       9.3 ms |

The same on Bun 1.4.5:

| Work                                         |     Gate | GrowthBook |  Unleash | Flagsmith | LaunchDarkly |
| -------------------------------------------- | -------: | ---------: | -------: | --------: | -----------: |
| Boolean flag, same user again                | 0.017 µs |   0.072 µs | 0.067 µs | 0.0036 µs |      0.25 µs |
| Ten rules, same user again                   | 0.015 µs |    0.63 µs |  0.68 µs | 0.0040 µs |      0.99 µs |
| Boolean flag, new user                       |  0.70 µs |   0.091 µs | 0.098 µs |    3.8 µs |      0.30 µs |
| Ten rules, new user                          |  0.97 µs |    0.66 µs |  0.73 µs |    4.0 µs |       1.0 µs |
| 50% rollout, new user                        |  0.93 µs |    0.21 µs |  0.16 µs |    4.2 µs |      0.58 µs |
| 1,000 flags of ten rules, new user           |  0.47 ms |    0.74 ms |  0.68 ms |   0.47 ms |      0.97 ms |
| Take in a configuration of those 1,000 flags |   7.7 ms |    0.40 ms |  0.90 ms |    2.3 ms |       6.9 ms |

### What the figures say

- **Gate is slowest at taking in a configuration.** It checks every field against the definitions and refuses the document if one is wrong. The others have no definitions to check against and trust what their server sends.
- **Gate is slow for a single flag of a new user.** It creates a scope with a checked context and removes it afterwards. That cost is paid once for each user or request, not for each flag.
- **Gate and Flagsmith are fastest for a user they know,** because both keep results. Flagsmith decides all flags when it is asked for a user and then only looks them up. Gate decides a flag when it is first read. The others apply the rules again on every read.
- **For many flags at once,** Gate and Flagsmith are level: their ranges overlap on both runtimes. The other three take longer here.

All of these are small. A server that decides 20 flags for a request spends microseconds on it with any of the five. Choose by [what they do](compared.md), unless you decide thousands of flags in a row or replace a large configuration many times a second.

### How it was measured

- Before anything is timed, each SDK must give the expected answers: the flag that is on, ten rules for people who match any of them or none, a rollout that selects 48% to 52% of 10,000 people and gives each the same answer twice, and a flag that an update turns off.
- Every SDK runs in processes of its own, three for each runtime, in an order that rotates. Each process gives 20 rounds after a warm-up, so a median covers 60 rounds.
- The raw file has all rounds and the 5th and 95th percentile of each row. In a typical row the 95th percentile is about 1.1 times the 5th, and at most 2.03 times. The widest are configuration updates of Unleash and GrowthBook on Bun, and most rows of Gate on Node.js, at 1.7 to 1.9 times.
- Reports, usage counts and polling are off in all SDKs. A process that tries to open a connection fails.
- "Same user" uses what an application can keep for one user: the scope in Gate, a scoped instance in GrowthBook, the flags object in Flagsmith, and the context in Unleash and LaunchDarkly.

### What makes the comparison unequal

- **The SDKs do not do the same.** Gate also checks authority, tenants, prerequisites, groups and what the client can run. LaunchDarkly has several kinds of context, and Flagsmith overrides for single identities. None of this is used here, but the code looks for it.
- **LaunchDarkly and Flagsmith answer with a promise.** Their figures include waiting for it: one for each flag with LaunchDarkly, one for each user with Flagsmith.
- **Flagsmith has no rules for each flag.** Its flags share segments, so the ten rules are ten segments, and each is tested once for all 1,000 flags. It also decides every flag of the environment, even when you want one. The rows for one flag therefore use an environment of three flags.
- **Unleash has no function to replace the data of a client that runs offline.** Its last row creates a new client from the data.
- **The last row starts from JSON text** and includes parsing it. How the text arrives is not included. Flagsmith gets it through its `fetch` option, answered from memory, and LaunchDarkly through its option for an own data source.
- **Each product assigns people to a rollout in its own way,** so the same person can be in one and not in another.

Command: `bun benchmarks/gate/contenders.ts`. It takes about a minute, needs Node.js next to Bun, and prints both tables. Add `--record` to write the file.

## Bundle size

A browser client that defines one Boolean feature and evaluates it, without configuration, may take at most 8 KiB (8,192 bytes) after minification and gzip. A test builds this client with Bun and fails above the limit. The same test checks that the code for percentage rollouts is absent, and that it is present in a client that uses `configured`. The size of that second client has no limit.

Command: `bun test packages/gate/core/src/features.test.ts -t A-15`. It passes or fails and does not print the size.

Next to the browser SDKs of the other products, each in a client that reads one Boolean flag:

| Client                                             | Rules are applied in | Minified and gzip |
| -------------------------------------------------- | -------------------- | ----------------: |
| Gate, definitions only                             | the browser          |            8.1 kB |
| Gate, with configuration                           | the browser          |           10.5 kB |
| Gate, with configuration loaded and polled         | the browser          |           12.9 kB |
| GrowthBook, `@growthbook/growthbook` 2.2.0         | the browser          |           15.9 kB |
| Gate, with the decisions of a server               | the server           |            6.0 kB |
| Unleash, `unleash-proxy-client` 3.8.3              | the server           |            8.1 kB |
| Flagsmith, `@flagsmith/flagsmith` 12.6.1           | the server           |           12.7 kB |
| LaunchDarkly, `@launchdarkly/js-client-sdk` 4.14.8 | the server           |           40.3 kB |

A kB is 1,000 bytes. Compare only clients that apply the rules in the same place. The clients of the other products do more than the ones of Gate: they load and refresh their data, store it in the browser and can send usage or events. Gate with the decisions of a server only reads them. Command: `bun benchmarks/gate/size.ts`.

## What CI checks

| Check                                                                                        | In CI |
| -------------------------------------------------------------------------------------------- | ----- |
| The 8 KiB limit                                                                              | yes   |
| Memory: after a warm-up, 40,000 more scopes, disposed after use, add less than 2 MiB of heap | yes   |
| The recorded files are unchanged, and each summary follows from its samples                  | yes   |
| The recording of Gate alone is within the time budgets below                                 | yes   |
| Two tests with very large definitions and documents finish within 2 seconds each             | yes   |
| The timings on this page, measured again with the current code                               | no    |

The budgets are provisional: a median of 1 µs for a repeated read, and a 95th percentile of 50 µs for a first decision and 100 ms for the first configuration.

CI does not run `bench:gate`, and there is no limit on the ratio to the plain loop. The two tests with a time limit only catch work that grows much faster than its input. A change that makes evaluation somewhat slower therefore does not fail a build. Run the command before and after such a change on the same machine.

## What was not measured

- Browsers. All timings are from Node.js and Bun on one machine.
- Nested conditions, prerequisites, exclusion groups, tenants and preferences.
- Many scopes that are subscribed at the same time. The benchmark of Gate alone subscribes one scope.
- `explain`, hydration, providers and loading of implementations.
- The framework bindings, the server package, the control plane and its console.
- Startup time, and the memory that an engine or a scope holds.
- Other feature flag products than those above, and their SDKs for other languages.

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
