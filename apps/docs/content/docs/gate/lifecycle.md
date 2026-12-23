# Lifecycle

Most features are temporary. This page shows how to compare a new configuration with the current one before you publish it, how to find features nobody needs any more, and how to remove one without breaking clients that still run. The code is the checked example [Comparing configurations and finding stale features](/docs/examples/gate-analysis).

The functions come from `@joinbud/gate/analysis`. They read documents and return results. They never change an engine.

```steps A typical path of a feature, with the lifecycle value for each stage
# Development | draft: the code is merged, and the feature is off by default
# Internal preview | internal: a rule turns it on for your own people
# Labs or beta | alpha, beta or preview: interested users opt in, or a channel gets it
# Progressive rollout | still beta or preview: a rollout share grows from a few percent to everyone
# General availability | ga: everyone has it, and its Labs entry is graduated
# Retirement | deprecated, retired or archived: the losing code and then the definition are removed
```

This is a recommendation. The engine does not enforce an order, and a feature may skip stages.

## Give every feature an owner

`owner` names a team, `reviewAtMs` is the date on which it should reconsider the feature, and `lifecycle` states the stage, such as `beta`, `ga` or `deprecated`:

::example gate-definitions#described

None of these changes a decision. A feature past its review date keeps working. The dates are only useful if something reads them, such as a weekly job that calls `staleFeatures`.

## Compare two configurations

::example gate-analysis#documents

`diffPolicies` returns one entry for each feature whose policy differs, with the policy before and after:

::example gate-analysis#diff

`warnings` point out changed rollouts that affect people who already have a value:

| Effect      | Meaning                                                          |
| ----------- | ---------------------------------------------------------------- |
| `reassigns` | The key, salt or identity changed, so everyone is assigned anew  |
| `moves`     | Some people get another value                                    |
| `shrinks`   | Some people lose the value, also because the rollout was removed |

A warning looks at one rollout alone. Other rules, windows and conditions can add to its effect or hide it. The next function shows the combined result.

### Segments

`diffSegments` does the same for [segments](targeting.md#segments). It counts the members that a list gained and lost, and does not return their ids. `usedSegments` names the segments that decide something, directly or through another segment:

::example gate-analysis#segments

## Try a configuration on a sample

`simulate` evaluates every feature for a list of contexts, once with the current and once with the new configuration, and returns the decisions whose value or availability differs:

::example gate-analysis#simulate

This is a shadow evaluation: the new configuration is evaluated next to the live one, but only in two private engines. No user sees a result, no listener runs, and nothing is published. Each entry has the position of the context, the feature, and the decision before and after with its reason.

Some limits to know:

- The result is only as good as the sample. Take contexts that your servers really evaluated, including tenants and channels with few users.
- All contexts must be from one environment. Each is evaluated at its own `nowMs`, so use a later time to see what a window will do.
- Stored preferences and stored assignments are not part of a context, so they are not considered. People who chose a value may see less change than the result says.
- To include tenants, pass their configurations as `tenants` next to `config`, on both sides. A feature that waits for a missing tenant configuration is unavailable on both and shows no difference.
- `simulate` throws a `FeaturesError` if a configuration or a context is invalid.

Contexts contain identities and attributes of real people. Treat a stored sample like other personal data, or replace the ids. Other ids fall into other places of a rollout, so single results change then, while the shares stay similar.

The [command line](cli.md) offers the same comparison and simulation for files, and the [control plane](control-plane.md) adds reviews.

## Find stale features

::example gate-analysis#stale

| Reason               | Meaning                                                           |
| -------------------- | ----------------------------------------------------------------- |
| `review-due`         | `reviewAtMs` has passed                                           |
| `end-of-life`        | The stage is `deprecated`, `retired` or `archived`                |
| `window-ended`       | The feature's window is over, so it is unavailable for good       |
| `kill-switch-lapsed` | The kill switch ended by itself but is still in the configuration |
| `same-for-everyone`  | Policy gives everyone who may have the feature the same value     |

The result is a hint, not proof. `same-for-everyone` looks at the configuration alone: it reports an enforced or assigned value, and a first rule that gives everyone one value. It does not know whether tenants or other environments differ, and it does not report a feature that has no policy at all. The functions do not search your code.

## Remove a feature

Clients that you released earlier keep running with their old definitions. Remove a feature in this order:

1. **Settle it.** Assign the final value. If that is to reach everyone, also remove the feature's window, eligibility and entitlement, which would still deny it. Leave it so for as long as you want to be able to go back.
2. **Release code that no longer reads it.** Keep the definition for now, and change its `default` to the final value. Remove the implementations that lost.
3. **Remove prerequisites that name it.** A definition that requires an undefined feature is invalid.
4. **Remove its policy** from the project configuration and from every tenant configuration. A configuration that names an undefined feature is refused as a whole, so this has to happen before the next step reaches production. Builds from before step 2 fall back to their own `default` now, so wait until they are gone if that is not the final value.
5. **Delete the definition** and release.

If you change the [manifest id](definitions.md#the-manifest-id) in the last step, new builds accept only configurations with the new id, and old builds only those with the old one. Publish both until the old builds are gone.

Never use the key again for something else. Old builds, stored preferences and stored tenant settings would apply to the new feature.
