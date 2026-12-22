# How it works

This page explains how the engine reaches a decision, what a decision contains, and when it changes. Read it once before you write rules, because the order explains most surprises.

## The parts

- **Definitions** ship with your code. They say which features exist and which values are valid.
- **A configuration** is a JSON document that changes decisions without a new build. There is one per project and environment, and optionally one per tenant.
- **An engine**, from `createFeatures`, holds the definitions and the configurations in effect.
- **A scope**, from `engine.scope(context)`, evaluates features for one context: a user or request, an environment, attributes and a time.

## The order of a decision

The engine first looks for a reason to deny the feature. Only if there is none does it choose a value.

```mermaid
flowchart TD
  A[Denied? Not ready, expired, kill switch, window, eligibility, entitlement, tenant, capabilities] -->|yes| U[Unavailable, safeDefault]
  A -->|no| B[Choose a value: first source that has one]
  B --> C[Does the client support the variant?]
  C -->|no| F[Fall back to safeDefault]
  C -->|yes| D[Are all prerequisites met?]
  F --> D
  D -->|no| U
  D -->|yes| E[Is a member of the group with a larger priority active?]
  E -->|yes, and this one is active| U
  E -->|otherwise| R[Available, with the value]
```

### 1. Denials

These are tested in this order, and the first that applies ends the evaluation:

1. The configuration the feature waits for has not arrived.
2. The configuration has expired, unless the definition says `onExpired: 'last-known-good'`.
3. A kill switch is active.
4. The time is outside the feature's window.
5. The feature's eligibility condition is not known to hold.
6. The feature's entitlement condition is not known to hold.
7. The tenant denied the feature.
8. The client lacks a capability the feature needs.

Because denials come first, no source of values can get past one. A user's choice, an enforced value and a value fixed by the build are all denied by a kill switch.

### 2. The value

The first source that supplies a value wins:

1. a value fixed by the [build](build.md)
2. an override during development
3. a value that policy enforces
4. a value that policy assigns for the environment
5. a value that the tenant assigns
6. the user's preference
7. the first [rule](targeting.md) that yields a value
8. the `default` of the definition

[Authority](authority.md) explains who may use which source.

### 3. Compatibility, prerequisites and groups

A variant that needs a capability the client lacks is replaced by the `safeDefault`. Then every [prerequisite](definitions.md#prerequisites) has to be available with the expected value. Last, of all active members of an [exclusion group](definitions.md#exclusion-groups) only the one with the largest priority stays available.

These tests come after the value, so a prerequisite that misses its own rollout also makes the features that depend on it unavailable.

## Available is not the same as on

`evaluate` returns a decision with both `available` and `value`:

| `status`      | `available` | `value`                                                    |
| ------------- | ----------- | ---------------------------------------------------------- |
| `resolved`    | `true`      | The chosen value                                           |
| `fallback`    | `true`      | `safeDefault`, because the client lacks the chosen variant |
| `unavailable` | `false`     | `safeDefault`                                              |
| `error`       | `false`     | `null`, from `lookup` with a key that is not defined       |

A Boolean feature that is `false` and available was decided to be off. One that is unavailable was denied. `isEnabled` is true only if the feature is available and true. For the other kinds, `value` and `variant` return the `safeDefault` while the feature is unavailable, so check `available` when the difference matters.

## Reasons

`reason` says why a feature has its value. For an available feature:

| Reason                 | Meaning                                                |
| ---------------------- | ------------------------------------------------------ |
| `static`               | Fixed by the build                                     |
| `override`             | Forced during development or in a test                 |
| `enforced`             | Enforced by policy                                     |
| `environment`          | Assigned by policy for the environment                 |
| `tenant`               | Assigned by the tenant                                 |
| `preference`           | Chosen by the user                                     |
| `rule`, `rollout`      | A rule gave the value; `ruleId` names it               |
| `default`              | Nothing else gave a value                              |
| `incompatible-variant` | The client lacks the chosen variant, status `fallback` |

For an unavailable one:

| Reason                | Meaning                                             |
| --------------------- | --------------------------------------------------- |
| `not-ready`           | Waiting for a configuration                         |
| `expired`             | The configuration has expired                       |
| `kill-switch`         | Switched off by a kill switch                       |
| `outside-window`      | Before or after the feature's window                |
| `not-eligible`        | The eligibility condition is not known to hold      |
| `not-entitled`        | The entitlement condition is not known to hold      |
| `tenant-denied`       | Denied by the tenant                                |
| `incompatible-client` | The client lacks a capability the feature needs     |
| `prerequisite`        | A required feature does not have the expected value |
| `conflict`            | A group member with a larger priority is active     |
| `unknown-feature`     | The key is not defined, status `error`              |

A client that shows decisions made by a [server](server.md) reports `projected`.

To see every step, use `explain`:

::example features-targeting#explain

`explain` names context fields without their values, except for the time. It still reveals the structure of your policy, so do not send it to clients.

## Revisions

Every configuration has a revision, a number that only grows. The engine replaces a configuration as a whole: a reader sees the old revision or the new one, never a mixture. A decision carries the `revision` in effect, which is 0 before the first configuration.

A scope follows the engine, so its decisions change when a new configuration is applied. A scope created with `pinned: true` keeps the configurations that were in effect when it was created. Use that for a server request, so that two reads in one request agree.

## Subscriptions

`scope.subscribe(key, listener)` calls the listener when the value or the availability changes. A change of the reason or the revision alone is not reported.

- The listener is not called for the current decision.
- All affected decisions are known before the first listener runs.
- A change made inside a listener is delivered after the current round, so listeners see changes in order.
- A listener that throws does not stop the others. Its error goes to the `onError` option of `createFeatures`, or surfaces as an unhandled rejection.

`getSnapshot` returns the same object until the value or the availability changes. Framework bindings rely on that. Its `revision` can therefore be older than the one from `evaluate`.

## Time

The engine never reads a clock and never starts a timer. The time in the context stays the same until you change it:

::example features-targeting#time

A long-lived scope needs a call to `refreshTime(Date.now())` when a window, a kill switch or an expiry may have passed, for example once a minute and when a browser tab becomes visible again. A scope per request gets the current time when it is created.
