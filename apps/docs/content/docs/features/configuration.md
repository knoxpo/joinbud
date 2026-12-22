# Configuration

A configuration is a JSON document that changes decisions without a new build. This page explains its fields, how an engine accepts or refuses one, and how to switch a feature off. The code is the checked example [Validating and applying configuration](/docs/examples/features-configuration).

## Prepare the engine

An engine accepts configuration only with the `project` option, which names the project, and with an environment:

::example features-configuration#engine

Without `project`, the engine uses the definitions alone and refuses every configuration. `configured` is a separate function so that a bundler can leave targeting and validation out of a client that does not need them.

## The document

::example features-configuration#envelope

| Field           | Meaning                                                               |
| --------------- | --------------------------------------------------------------------- |
| `schemaVersion` | Always 1                                                              |
| `revision`      | A whole number from 1 that grows with every publication               |
| `project`       | Must be the engine's project                                          |
| `environment`   | Must be the engine's environment                                      |
| `manifestId`    | Must be the `id` of the definitions                                   |
| `issuedAtMs`    | Optional. When it was published, for people                           |
| `expiresAtMs`   | Optional. When it stops being trusted                                 |
| `rollbackOf`    | Optional. The revision whose content it restores, for people          |
| `features`      | The policy of each feature. Features without one use their definition |

A policy can contain `killSwitch`, `killSwitchUntilMs`, `window`, `eligibility`, `entitlement`, `enforce`, `assign`, `ruleAssignments` and `lifecycle`. See [Authority](authority.md) and [Targeting](targeting.md).

A document is complete. Applying one replaces the previous one, so a feature that it leaves out returns to its definition.

## Apply it

::example features-configuration#receive

`features.apply(document)` takes a parsed document, checks all of it and puts it into effect in one step. On success it returns the `revision` and the keys whose policy `changed`. To start with a configuration, pass it as `config` to `createFeatures`, which throws if it is refused.

[Providers](providers.md) do this for you: they load a configuration, keep it current and retry.

> Whoever receives a configuration can read all of it: every rule, every country or user id in a condition, and the features you have not announced. Do not send the complete document to a browser. The [server package](server.md) makes a reduced one.

## Refused documents

When `apply` refuses a document it returns `ok: false` and does not throw. The last accepted configuration stays in effect:

::example features-configuration#refused

| Code             | Meaning                                                                |
| ---------------- | ---------------------------------------------------------------------- |
| `invalid`        | The document has problems, listed in `issues` as a path and a code     |
| `scope-mismatch` | It is for another project, environment or tenant                       |
| `stale-revision` | Its revision is not larger than the one in effect, given as `revision` |

Validation is strict on purpose. An unknown field is an error, because a build that skipped a restriction it does not understand would grant too much. One bad policy refuses the whole document. Issues never contain the rejected value.

Log refused documents. The application keeps working with old policy, so nothing else tells you that a publication did not arrive.

## Kill switches

`killSwitch: true` makes a feature unavailable for everyone, whatever else assigns a value:

::example features-configuration#kill-switch

With `killSwitchUntilMs` it ends by itself at that time, in each scope whose [time](how-it-works.md#time) has reached it. Without it, it stays until a later revision removes it.

A kill switch works only where the new revision arrives. A client that is offline, or has not asked yet, keeps the old decision until then. For an operation that must stop now, refuse it on the server as well.

## Expiry

After `expiresAtMs`, features become unavailable with the reason `expired`, unless their definition says `onExpired: 'last-known-good'`:

::example features-configuration#expiry

Expiry limits how long a client that lost its connection trusts old policy. Set it only if you publish or renew configurations more often than that. It affects every feature without `last-known-good`, also those that the document does not mention.

## Roll back

Revisions never go back. To restore old content, publish it again with a larger revision:

::example features-configuration#rollback

## Validate a document yourself

`@joinbud/features/schema` checks documents without an engine, for example in an endpoint, a test or a deployment script. Each function returns `{ ok: true, value }` or `{ ok: false, issues }`:

| Function               | Takes          | Checks                               |
| ---------------------- | -------------- | ------------------------------------ |
| `parseJson`            | Text           | That it is strict JSON               |
| `parseManifest`        | Text           | Definitions                          |
| `parseConfig`          | Text           | A project configuration              |
| `parseTenantConfig`    | Text           | A [tenant](tenants.md) configuration |
| `validateManifest`     | A parsed value | Definitions                          |
| `validateConfig`       | A parsed value | A project configuration              |
| `validateTenantConfig` | A parsed value | A tenant configuration               |

Prefer the functions that take text. `JSON.parse` silently keeps the last of two fields with the same name, so a document could show a reviewer one value and apply another. The parsers refuse repeated fields, and text larger than 16 MiB.

The functions for configuration check it against the definitions. They do not know which project, environment or tenant you expect. `apply` compares those.

`canonicalJson` writes a document with sorted fields and no spaces, so that equal documents give equal text. Use it to store, compare or hash them:

::example features-configuration#manifest

If a file wraps several documents, parse it once and validate its parts:

::example features-configuration#bundle

The [command line](cli.md) does the same checks on files.
