# Labs

Labs lets your users switch chosen features on or off for themselves, such as a new layout they want to try early. This page shows how to offer the choice, save it, carry it over at sign-in and clean up when the feature is finished. The code is the checked example [Labs](/docs/examples/gate-labs).

::demo gate-labs Try three features as a user of this Labs page. Every choice is stored as JSON, also an opt-out. With the kill switch on, a stored choice stays in the list without effect, and opting in is refused with the code unavailable.

## Offer a feature

Two fields of a [definition](definitions.md) matter. `authority.user` allows a user's choice to count, and `labs` describes it for a settings page:

::example gate-labs#define

- A Boolean feature is opted in with `true` and out with `false`. A variant feature names `optInVariant` and `optOutVariant`, and users can choose only those two. `wide` above is out of their reach.
- `labs.channels` and `labs.eligibility` limit who may choose. They do not limit who may have the feature. For that, use `eligibility` in the [configuration](configuration.md).
- Mark the feature `client-resolved` or `server-resolved`. A `server-only` feature, which is the default, is never listed.
- String, number and JSON features cannot be in Labs.

A choice outranks targeting rules and the default. It does not outrank a denial, such as a kill switch, or a value that the build, the project's `enforce` or `assign`, or a tenant sets. See [Authority](authority.md).

## List the choices

The examples below use one scope for a visitor who has not signed in:

::example gate-labs#scope

`listLabs` returns what this user may choose, in the order of the definitions:

::example gate-labs#list

Show the choice and the effect separately. `preference` is what the user stored. `decision` is what is in effect, and `active` tells whether that is the opted-in value. A feature with a stored choice stays in the list when the user may no longer change it, with `editable` set to false, so that the page can explain why.

`listLabs` needs a scope, not the result of `hydrateFeatures`. In a browser that only shows the [server's decisions](server.md), build the list on the server. Send only the fields the page shows, as `labsPage` does: `decision` also contains the reason and the rule, which reveal your policy.

## Save a choice

You provide the storage. The save function receives all preferences of the scope:

::example gate-labs#save

On the next visit, pass what you stored to the scope: `features.scope(context, { preferences })`.

`choosePreference` applies the choice at once and then saves it:

::example gate-labs#choose

An accepted choice, with a save that succeeds and one that fails:

```mermaid
sequenceDiagram
  participant P as page
  participant C as choosePreference
  participant S as scope
  participant D as your save function
  P->>C: choose true
  C->>S: setPreference, in effect at once
  Note over C,D: waits for earlier saves of this scope
  C->>D: save this choice with those already stored
  alt save succeeds
    D-->>C: stored
    C-->>P: ok
  else save fails
    D-->>C: error
    C->>S: return to the last stored choice
    C-->>P: throw the error
  end
```

`choosePreference` returns why a choice was refused:

| Code              | Meaning                                                                 |
| ----------------- | ----------------------------------------------------------------------- |
| `unknown-feature` | The feature is not defined                                              |
| `invalid-value`   | The value is not one that users may choose                              |
| `not-permitted`   | The feature is not open to user choices, or not to this user            |
| `unavailable`     | The user opted in, but the feature is denied at the moment              |
| `overruled`       | The user opted in, but something with more authority sets another value |

The last two apply only to opting in, because the user would otherwise be told something that is not true. Opting out is stored whenever the user may choose. `undefined` clears the choice.

On the server, authenticate the user yourself, store the choices under that user and not under an id from the request body, and pass what you receive through `prunePreferences`. A choice is not a permission: every operation still needs its own check on the server.

### Conflicts between saves

- Saves of one scope run one after the other. Each contains its own choice and those already stored, never one that is still waiting.
- If a save fails, the scope returns to the last stored choice for that feature and `choosePreference` throws the error. A newer choice for the same feature is left alone.
- If you replace the preferences or change the user or tenant of the scope, choices that still wait are not stored. Their calls throw a `FeaturesError` with the code `superseded`.
- A save that has started cannot be recalled. This is why `saveFor` above is bound to one user.

This order holds within one scope. Two tabs or devices each send all the preferences they know, so the later save replaces the earlier one. If that matters to you, let the save function send only the changed feature and combine it on the server.

## When policy intervenes

Suppose the project switches instant search off:

::example gate-labs#policy

The choice stays stored but has no effect: the entry has `preference: true` and `active: false`. When the kill switch is lifted, the choice counts again without any action by the user.

## Sign-in

Choices made before sign-in belong to an anonymous visitor. Nothing merges them by itself, because only your application knows whether both are the same person. `mergePreferences` combines them, and where both have a choice, the account wins:

::example gate-labs#sign-in

Do not merge the choices of two accounts, or of one account in two tenants. After merging, delete the stored anonymous choices. Otherwise the next person who signs in on the same device gets them too.

A scope keeps its preferences when you change the user with `updateContext`. Whenever the user changes, also at sign-out, call `replacePreferences` with the choices of the new user, or with `{}`.

## When a feature is finished

Set `graduated: true` when the feature is there for everyone. It leaves the list and stored choices are ignored from then on, including opt-outs. Set `default` to the final value in the same release.

`prunePreferences` drops choices that can never count again: those of removed or graduated features, those of features that no longer let users choose, and values that are no longer offered.

::example gate-labs#finished

It keeps choices that are only suppressed for now. Run it when you load or store preferences. If you may have to roll the release back, wait until that is over, because a dropped choice is gone.

## Next

- [Self-hosting](self-hosting.md#decide-who-gets-what): see and preview Labs in the console.
- [Lifecycle](lifecycle.md): from the first draft to removing the feature.
- [Authority](authority.md): who can set which value.
