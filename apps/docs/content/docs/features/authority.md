# Authority

This page explains who may set the value of a feature: your code, project policy, a tenant or a user. It also explains why none of them can get past a denial.

## Who may do what

Project policy, meaning the project configuration, may always deny a feature, assign a value for the environment and write rules. Everything else has to be allowed by the definition:

| In the definition                       | Allows                                                                       |
| --------------------------------------- | ---------------------------------------------------------------------------- |
| `authority.server: 'enforce'`           | Project policy may use `enforce`, which outranks tenants, users and `assign` |
| `authority.tenant: 'restrict'`          | A tenant may deny the feature for itself                                     |
| `authority.tenant: 'assign'`            | A tenant may deny the feature and also choose a value                        |
| `authority.user: 'eligible-preference'` | A user may choose a value                                                    |

::example features-definitions#authority

Authority is part of the code, so a configuration cannot extend it. A project or tenant configuration that uses a field it has no authority for is refused as a whole, with the issue code `authority`.

## Which value wins

From strongest to weakest:

1. `static` values, fixed by the [build](build.md)
2. `overrides`, accepted only in the environments `development`, `local` and `test`
3. `enforce` in the project configuration
4. `assign` in the project configuration
5. `assign` in the tenant configuration
6. the user's preference
7. the first [rule](targeting.md) that yields a value
8. `default` in the definition

::example features-definitions#precedence

::demo features-authority Set each source and see which one decides. A stronger source outranks the ones below it, and a denial beats all of them.

Two consequences are easy to miss:

- `assign` in the project configuration also outranks tenants and users. To set a starting value that they may change, use a rule without a condition.
- A preference outranks every rule, also when the user opted out. A rollout does not bring back a feature that someone switched off.

## Denials always win

A denial makes the feature unavailable, whatever value was assigned. Nothing in the list above outranks one.

| Denial                           | Set by                                        |
| -------------------------------- | --------------------------------------------- |
| `killSwitch`                     | Project configuration, for every feature      |
| `window`                         | Project configuration                         |
| `eligibility`, `entitlement`     | Project configuration                         |
| `deny`                           | Tenant configuration, with tenant authority   |
| Required capabilities            | Definition                                    |
| Prerequisites and groups         | Definition                                    |
| Missing or expired configuration | `bootstrap` and `onExpired` in the definition |

`killSwitch: false` and `deny: false` grant nothing. They only do not deny.

## Eligibility and entitlement

Both are [conditions](targeting.md#conditions) for the whole feature, and both deny it when they are not known to hold. They differ only in the reason they report:

- `eligibility` answers whether the feature is meant for this person. Reason: `not-eligible`.
- `entitlement` answers whether this person has paid for it or was granted it. Reason: `not-entitled`, so that your application can offer an upgrade.

An entitlement here is a condition on the attributes you pass in. The package does not know your plans or your billing. Pass attributes that your server has verified, and check the entitlement again on the server when the operation runs.

## User preferences

A scope gets stored preferences when it is created, and `setPreference` changes one:

- A preference that is not permitted is ignored but kept, so that it applies again when the user becomes eligible.
- `setPreference` returns `{ ok: false, code }` when a choice would not take effect: `not-permitted`, `invalid-value`, `unavailable`, `overruled` or `unknown-feature`.
- A choice against a feature is stored even when something stronger currently decides.
- The scope does not save anything. Storing choices is your task, or that of [Labs](labs.md).

What `setPreference` checks for a defined feature, in this order. Clearing a choice with `undefined` needs no check:

```mermaid
flowchart TD
  A[May users choose this value?] -->|no| B[invalid-value]
  A -->|yes| C[May this user choose?]
  C -->|no| D[not-permitted]
  C -->|yes| E[Is it the opt-out value?]
  E -->|yes| S[Choice kept in the scope]
  E -->|no| F[Is the feature available with the choice?]
  F -->|no| G[unavailable]
  F -->|yes| H[Is the choice the value in effect?]
  H -->|no| I[overruled]
  H -->|yes| S
```

Only Boolean and variant features can have preferences. `labs` on a definition limits who may choose and which variants they may choose.

## Authority is not authorization

These settings decide which source determines a value. They do not check who is calling. Your server has to verify that a person may change the configuration of a project or a tenant, and it has to authorize the operations behind a feature. See [Security](security.md).
