# Agent guide

This page is for coding agents and the people who direct them. JoinBud Gate is a set of packages for feature flags. The page states its rules, the patterns to copy and the mistakes to avoid.

## Mental model

1. **Definitions are code.** `defineFeatures` says which features exist, their type, their `default` and their `safeDefault`. Keys and values are typed from it.
2. **A configuration is data.** It is a JSON document with a revision that changes decisions without a new build. An engine works without one.
3. **The engine is shared, a scope is not.** `createFeatures` holds the definitions and the configuration. `engine.scope(context)` decides for one user or one request, and whoever creates a scope disposes it.
4. **Denials come before values.** A kill switch, a closed window or an unmet eligibility makes a feature unavailable, whatever value was assigned. It then has its `safeDefault`. [How it works](how-it-works.md#the-order-of-a-decision) has the full order.
5. **The engine does nothing by itself.** It performs no I/O and reads no clock. You supply the configuration, the context and the time.

## Imports

| Need                                               | Import from                                                |
| -------------------------------------------------- | ---------------------------------------------------------- |
| `defineFeatures`, `createFeatures`, `configured`   | `@joinbud/gate`                                            |
| Forced values in tests                             | `@joinbud/gate/testing`                                    |
| Validation of untrusted JSON                       | `@joinbud/gate/schema`                                     |
| A configuration from an address, kept current      | `@joinbud/gate/providers`                                  |
| Loading only the selected implementation           | `@joinbud/gate/orchestration`                              |
| Features that users choose                         | `@joinbud/gate/labs`                                       |
| Exposures and events for experiments               | `@joinbud/gate/measure`                                    |
| Decisions of a server, sent to its page            | `@joinbud/gate-server`                                     |
| Decisions of a server, read in the browser         | `@joinbud/gate/hydration`                                  |
| UI                                                 | `@joinbud/gate-react`, `-angular`, `-vue`, `-svelte`       |
| Delta signals                                      | `@joinbud/gate-delta`                                      |
| Route guards and services in a JoinBud application | `@joinbud/gate-joinbud/router`, `@joinbud/gate-joinbud/di` |

[Installation](installation.md) lists every entry point of `@joinbud/gate` and the peers of each package.

## Canonical patterns

### Define and read

::example gate-quick-start#define

::example gate-quick-start#read

### Apply a configuration

::example gate-quick-start#apply

### Reading in React

::example gate-react#bindings

::example gate-react#components

### One scope per request

::example gate-hydration#request

### Forced values in a test

::example gate-testing#force

## Rules

- **Never use a feature as access control.** The server authorizes every operation, whatever a flag says. See [Security](security.md).
- **Never put a protection behind a feature.** A denial turns the feature off, and the protection with it.
- **Check `available` before you activate a variant.** An unavailable variant feature still has a value, its `safeDefault`. `isEnabled` already includes the check.
- **Subscribe in components.** Use the binding of the framework, such as `useFeature`. A call to `scope.isEnabled` during a render does not follow changes.
- **Read once after you subscribe.** `subscribe` does not call the listener for the current decision.
- **Pass the time, and move it.** In a scope that lives long, call `refreshTime(Date.now())` when a window, a kill switch or an expiry may have passed.
- **Never reuse a scope for another user.** `updateContext` keeps the preferences and stored assignments. Create a new scope and dispose the old one.
- **Pin the scope of a request.** `pinned: true` keeps one configuration for the whole request. Do not pin the scope of a long job, because it never sees a later kill switch.
- **Build the context from the verified session.** Never take `subjectId`, `tenantId` or attributes from a request unchecked.
- **Check the result of `apply`.** It returns `{ ok: false, code, issues }` for a refused document and keeps the previous one. Every publication needs a larger `revision`, a rollback too.
- **Declare every attribute of your own that a condition uses.** An undeclared one makes the configuration invalid. Do not declare the [built-in ones](targeting.md), such as `tenantId`. A comparison with an attribute that is missing from the context is unknown and grants nothing, also with `ne` and `not`. Test for a missing one with `exists`.
- **Write percentages in basis points.** `percentageBps: 100` is 1%. Raise the percentage to widen a rollout, and keep its `key` and `salt`: changing either assigns everyone anew.
- **Use a rule without a condition for a starting value.** `assign` in the project configuration outranks tenants and users.
- **Set `visibility` for what a server sends to its page.** Without it, the projection leaves the feature out, and the hydrated features report it as unavailable. The policy of a `client-resolved` feature is public.
- **Use `overrides` only in `development`, `local` or `test`.** In any other environment `createFeatures` throws.

## Check your work

Test every value of a feature that the code still handles, and the case in which it is unavailable ([Testing](testing.md)). When a value is not what you expect, `scope.explain(key)` lists the steps up to the one that decided. Its result reveals policy, so do not send it to clients.

To add Gate to a project, run `joinbud gate init` ([Set up a project](../cli/gate.md#set-up-a-project)). For configuration files, run `joinbud gate validate <manifest> <config>` on every change, and `joinbud gate diff <old> <new>` to see which policies differ ([Command line](cli.md)). `joinbud gate stale <manifest>` names features that are due for review or removal. When a feature is finished, follow [Remove a feature](lifecycle.md#remove-a-feature).
