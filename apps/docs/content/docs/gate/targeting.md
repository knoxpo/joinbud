# Targeting

Targeting gives a feature to some people and not to others: by a condition, by a stable share of them, or by time. All of it is written in the project configuration. The code is the checked example [Rules, rollouts and time windows](/docs/examples/gate-targeting).

> A rollout is not an access control. It is not cryptographic, and a client can change its own context. Authorize on the server.

## The context

The context describes who the decision is for:

| Field          | Meaning                                                                       |
| -------------- | ----------------------------------------------------------------------------- |
| `environment`  | Required. The same as the engine's                                            |
| `nowMs`        | Required. The evaluation time in Unix milliseconds                            |
| `subjectId`    | A stable id of the signed-in user                                             |
| `anonymousId`  | A stable id that you gave to a visitor who is not signed in                   |
| `tenantId`     | The [tenant](tenants.md) the user acts in                                     |
| `channel`      | The release channel, such as `beta`                                           |
| `capabilities` | What the client can run                                                       |
| `attributes`   | Your own attributes, [declared in the definitions](definitions.md#attributes) |

The engine trusts the context. On a server, build it from the session and not from the request body.

## Conditions

::example gate-targeting#conditions

`eligibility` applies to the whole feature and denies it. Rules choose a value. They are tried in order, and the first one that yields a value wins. If none does, the feature has its `default`.

| Operator                 | Works on              | Compares with                     |
| ------------------------ | --------------------- | --------------------------------- |
| `eq`, `ne`               | text, number, Boolean | one value of the same type        |
| `in`                     | text, number          | a list of values of the same type |
| `gt`, `gte`, `lt`, `lte` | number                | a number                          |
| `contains`               | list of text          | one text                          |
| `exists`                 | any attribute         | nothing                           |

Combine conditions with `all`, `any` and `not`. Text is compared exactly, including upper and lower case, and nothing is converted: the text `"10"` is not the number 10.

### Missing attributes

A comparison with an attribute that is missing or has another type is neither true nor false but unknown. Unknown never grants anything: the rule does not match, and an eligibility denies.

`ne` and `not` follow the same rule. A condition "plan is not free" does not match someone whose plan you did not pass. This keeps a forgotten attribute from turning a feature on. To treat a missing attribute as a case of its own, test it with `exists`, which is always true or false.

::example gate-targeting#evaluate

## Segments

A segment is a group of people with a name, for example your beta testers. Conditions refer to it by the name, so a group that several features use is described once:

::example gate-targeting#segments

There are two kinds:

- **Rules:** `if` has a condition. Whoever it holds for is in the segment. It may refer to other segments, but not to itself in a circle.
- **A list:** `members` has up to 50,000 ids, and `identity` says what they are: `subjectId`, `anonymousId` or `tenantId`. If the context lacks this id, the condition is [unknown](#missing-attributes).

A configuration with segments has `schemaVersion: 2`. A version of the package from before segments refuses it and keeps the last configuration it has, so update your applications before you publish the first segment. Only the project's configuration has segments. Conditions of tenants cannot define their own.

> The configuration for clients is public. A feature that clients decide by themselves cannot use a list, because everybody could read the ids. The configuration is refused then.

A [JoinBud Gate server](segments.md) manages segments, imports lists from files and takes them from other tools.

## Percentage rollouts

A rollout gives a value to a stable share of identities. Shares are written in basis points: 100 is 1%, 10,000 is everyone.

::example gate-targeting#growth

The engine hashes the identity to one of 10,000 places and selects those below the percentage. So:

- The same person gets the same answer on every device and server, without anything being stored.
- Raising the percentage keeps everyone who already had the feature. Lowering it takes the feature from some of them.
- Real shares come close to the percentage but do not hit it exactly, above all with few people.

::demo gate-rollout Move the share and watch who is selected. Raising it keeps everyone who already had the feature, and a different rollout key selects other people.

The project, the environment, the rollout's `key` and `salt`, and the kind of identity are part of the hash. Changing any of these assigns everyone anew. Changing the revision, a condition or another feature does not. Two rollouts with the same key, salt and identity select the same people. Give them different keys to make them independent.

### Choosing the identity

| `identity`    | Use it for                                                                    |
| ------------- | ----------------------------------------------------------------------------- |
| `subjectId`   | Signed-in users                                                               |
| `anonymousId` | Visitors. The answer may change when they sign in and a rule uses `subjectId` |
| `tenantId`    | Features that everyone in an organization should get together                 |

If the context lacks the identity, the rollout selects nobody and the next rule is tried.

## Weighted rollouts

`allocations` divide people between several values:

::example gate-targeting#weighted

Weights add up to at most 10,000. People beyond the total get nothing from this rule, and the next rule is tried. Allocations occupy consecutive ranges in list order, so changing a weight that is not the last can move people from one value to another.

A `holdout` keeps a share of people out of every rollout that names it, so that you can compare them with everyone else. Use the same `percentageBps` and `identity` in all of them, or they hold out different people. A holdout concerns only the rollout: later rules are still tried for these people and may give them a value.

To keep people on their value when weights change, store what they got and pass it back:

::example gate-targeting#sticky

`assignments` maps a rollout key to a value. A stored value counts while the rollout still offers it with a weight above 0. A holdout comes before it. Storing assignments, and recording who saw what, is up to you: the package has no experiment statistics.

How a rule with a rollout is decided for one person:

```mermaid
flowchart TD
  A[Do the rule's window and condition hold, if it has any?] -->|no| N[Next rule, or the default after the last]
  A -->|yes| B[Does the context have the identity?]
  B -->|no| N
  B -->|yes| C[Is the person in the holdout?]
  C -->|yes| N
  C -->|no| D[Is there a stored value that is still offered?]
  D -->|yes| V[This value]
  D -->|no| E[Is the place inside a range of the rollout?]
  E -->|yes| V
  E -->|no| N
```

## Time windows

::example gate-targeting#window

A `window` on the feature makes it unavailable outside of it. On a rule, it only decides whether that rule is tried. `startMs` is inside the window and `endMs` is not. Either may be left out.

Nothing happens by itself when a window opens. The scope has to learn the time:

::example gate-targeting#time

## Find out why

`scope.explain(key)` lists each step, the rule that matched and the place a person got in a rollout. See [How it works](how-it-works.md#reasons).

The console of a [JoinBud Gate server](self-hosting.md#test-before-you-publish) shows the same steps for somebody you describe.

## Limits

A feature has up to 100 rules. One condition has up to 256 parts, nested up to 8 levels.
