# Definitions

A definition says that a feature exists, which values it can have and how it relates to others. This page covers everything you can write in `defineFeatures`. The code is the checked example [Kinds, defaults and dependencies](/docs/examples/features-definitions).

## Kinds

::example features-definitions#kinds

| Kind      | Value                                | Read it with         |
| --------- | ------------------------------------ | -------------------- |
| `boolean` | On or off                            | `isEnabled`, `value` |
| `variant` | One of the names in `variants`       | `variant`, `value`   |
| `string`  | Text, optionally limited by `schema` | `value`              |
| `number`  | A finite number, optionally limited  | `value`              |
| `json`    | Structured data that fits `schema`   | `value`              |

`evaluate` works for every kind and also returns the reason. A `json` object accepts exactly the listed `properties`; name the ones that may be missing in `optional`.

Keys consist of segments separated by dots. A segment starts with a lowercase letter and continues with letters, digits or underscores: `app.pageSize`, not `app.page-size`.

## Default and safe default

- `default` is the value of an available feature to which nothing else assigns one.
- `safeDefault` is the value of an unavailable feature: denied, expired or switched off. A variant that the client cannot run is replaced by it too. It must be something that is always safe to run.

A Boolean `safeDefault` is always `false`. For a variant feature it must be a variant that needs no capabilities.

> Do not put a protection behind a feature that has to be on, such as a permission check or two-factor login. A kill switch, an expired configuration or an unmet prerequisite turns the feature off, and the protection with it.

`bootstrap` says what happens while the project's configuration has not arrived, or the tenant's for a feature with [tenant authority](tenants.md#load-it-before-you-evaluate). `default` evaluates the feature without it, `unavailable` waits. Without `bootstrap`, a feature waits only if policy may [enforce](authority.md) its value. A Boolean feature that is on by default and has the purpose `operational` must state `bootstrap` or that authority, because someone has to decide whether it may run before the configuration can switch it off.

`onExpired: 'last-known-good'` keeps a feature working after its [configuration expired](configuration.md#expiry). Otherwise it becomes unavailable.

## Relations between features

::demo features-dependencies AI reporting requires advanced reporting and the AI engine, and shares a group with report tips. Turn off a requirement: AI reporting becomes unavailable with the reason prerequisite, and report tips, which had the reason conflict, take its place.

::example features-definitions#related

### Prerequisites

`requires` lists features that must be available with an exact value. If one is not, the dependent feature is unavailable with the reason `prerequisite`. Prerequisites cannot form a cycle, and a feature of kind `json` cannot be one.

### Exclusion groups

Of the members of a `group` that are active at the same time, the one with the largest `priority` stays available. The others become unavailable with the reason `conflict`. A Boolean member is active when it is true. A variant member names its `activeVariants`, which cannot include the safe variant.

Priorities are unique in a group, a feature belongs to at most one group, and members cannot depend on each other.

### Capabilities

A capability is a name that your client puts into the context, such as `webgpu`. `requiredCapabilities` on a variant replaces that variant with the safe one if the client lacks a capability. On the feature itself it makes the whole feature unavailable. This lets a configuration select a variant that older clients cannot run.

## Attributes

Rules may refer to context fields such as `channel`, and to attributes that you declare in the second argument of `defineFeatures`:

::example features-targeting#definitions

A type is `string`, `number`, `boolean` or `string[]`. A configuration whose condition uses an undeclared attribute is refused. Attributes in a context that are not declared are ignored.

## Visibility

`visibility` says what a server may send to a client:

| Value             | A client gets                                                                  |
| ----------------- | ------------------------------------------------------------------------------ |
| `server-only`     | Nothing. This is the default                                                   |
| `server-resolved` | The decision that the server made                                              |
| `client-resolved` | The decision, or the policy with all its rules, to evaluate the feature itself |

It controls what [`@joinbud/features-server`](server.md) includes. It does not hide the definitions: a client bundle that imports them contains every key, description and link. Keep private features in definitions that the client does not import.

## Description and ownership

::example features-definitions#described

`description`, `purpose`, `lifecycle`, `owner`, `tags`, `links` and `reviewAtMs` never change a decision. A feature with `lifecycle: 'retired'` still works. They exist for people and for [finding stale features](lifecycle.md#find-stale-features).

`authority` is covered in [Authority](authority.md) and `labs` in [Labs](labs.md).

## Errors

`defineFeatures` checks everything when it runs and throws one `FeaturesError`. TypeScript already reports a default that does not fit its variants or its JSON schema. The rest is found at run time:

::example features-definitions#invalid

`issues` lists problems as a path and a code, up to the first 100.

The result is a frozen manifest of plain JSON. You can [write it to a file](configuration.md#validate-a-document-yourself) for tools and servers that do not load your code.

## The manifest id

`id` identifies the set of definitions, and the engine refuses a configuration that names another one. The default is `default`. Change it when you change definitions in a way that old configurations should not be used with.

## Limits

One manifest holds up to 10,000 features, a chain of prerequisites up to 256, a list up to 1,000 items and a text up to 4,096 bytes in UTF-8. Value schemas nest up to 16 levels.
