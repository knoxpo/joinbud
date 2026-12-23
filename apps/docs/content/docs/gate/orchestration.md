# Loading modules

A feature often selects between two implementations, and a user should download only one of them. `@joinbud/gate/orchestration` decides first and loads afterwards. This page shows how to bind loaders to a feature, replace a running implementation and report what was used. The code is the checked example [Feature modules](/docs/examples/gate-orchestration).

::example gate-orchestration#define

::demo gate-module Search has three versions, and the configuration assigns one. Opening search runs only the loader of the selected version, once. Assigning another version loads nothing until search is opened again, and the kill switch selects the unavailable implementation instead of any version.

## Bind loaders to a feature

`featureModule` takes one loader for each variant, or `on` and `off` for a Boolean feature. TypeScript reports a missing one. In an application a loader is a dynamic import, `() => import('./canvas-chart')`, which your bundler turns into a separate file. The example uses functions that write to a log instead:

::example gate-orchestration#module

Policy chooses among these loaders and cannot name any other module or address.

## Load the selected one

::example gate-orchestration#load

- Loaders of implementations that are not selected are never called.
- Each loader runs once per `featureModule`. If it fails, the next `load()` tries again.
- If the decision changes while something loads, `load()` continues with the new selection.
- `load()` rejects when the scope was disposed before the implementation arrived.

The first argument can be a scope or the result of [`hydrateFeatures`](server.md).

### Unavailable and failed

::example gate-orchestration#failed

A feature that is denied loads none of its variants. If you give an `unavailable` loader, that one runs. Without it, `implementation` is `undefined`, so check it. The safe variant is not loaded in its place.

`failed` stands in when the selected loader fails, and `failure` holds the error. Without it, `load()` rejects. It does not cover a failure of the `unavailable` loader.

Not loading a module is not protection. Its file is still on your web server for anyone who knows the address, and the server must authorize whatever the module calls.

## Replace a running implementation

A chart that is on screen has to be removed before another one takes its place. `activateFeature` does the steps in order and keeps at most one instance active:

::example gate-orchestration#activate

Nothing is loaded until the first `apply()` or, unless you switch manually, the first change. When the selection changes:

1. The new implementation is loaded and `prepare` creates an instance. The old one is still active.
2. `deactivate` and `dispose` run for the old instance.
3. `activate` runs for the new one.

`dispose` runs once for every prepared instance, including one that is discarded because the selection changed again. So `prepare` must not have effects that `dispose` cannot undo.

One change that the activation follows, when no step fails:

```mermaid
sequenceDiagram
  participant F as feature
  participant A as activation
  participant O as old instance
  participant N as new instance
  F->>A: the decision changed
  alt feature is unavailable
    A->>O: deactivate and dispose at once
    A->>N: load, prepare and activate the unavailable one, if given
  else another value is selected
    A->>N: load and prepare
    Note over O: still active
    alt selection is still the same
      A->>O: deactivate, then dispose
      A->>N: activate
    else selection changed again
      A->>N: dispose, then start again
    end
  end
```

| Situation                       | Result                                                              |
| ------------------------------- | ------------------------------------------------------------------- |
| Loading or `prepare` fails      | The old instance stays, if the feature still permits it             |
| `activate` fails                | No instance is active                                               |
| The feature becomes unavailable | The instance is deactivated at once, before anything else is loaded |

Failures reject the `apply()` call that caused them. Failures of changes that the activation follows by itself go to `onError`. A failed switch is not repeated by itself: call `apply()` to try again. A step must not wait for `apply()`, because `apply()` waits for the step.

### When to switch

With `switch: 'immediate'`, which is the default, every change is followed. With `'manual'`, a new selection waits until you call `apply()`, for example at the next navigation, so that a page does not change under the user's hands. A denial does not wait in either mode: the instance is removed at once. With `'manual'`, the `unavailable` implementation still appears only at the next `apply()`.

### Clean up

Dispose the activation before its scope:

::example gate-orchestration#dispose

Disposing releases the instance. JavaScript cannot unload a module, so the code itself stays in memory until the page or process ends.

## Report exposure

To measure an experiment you need to know who saw a variant, not who had it assigned. `trackExposure` returns a function to call where the feature takes effect:

::example gate-orchestration#exposure

Each different combination of value, reason and rule of a feature is reported once per tracker. Nothing is reported while the feature is unavailable. Create a new tracker when the user of a scope changes, or the new user's exposures count as already reported. The report contains the key, value, reason, rule and revision, and nothing about the user. It is not sent anywhere: your callback does that, with the user's consent where it is required. [`@joinbud/gate/measure`](experiments.md#send-what-happens) is such a callback for the experiments of a JoinBud Gate server. With hydrated features the reason is always `projected` and the rule is missing, until a local scope [takes over](server.md#client-configuration).

## Next

- [Build-time exclusion](build.md): leave an implementation out of the bundle altogether.
- [React](react.md), [Angular](angular.md), [Vue](vue.md) and [Svelte](svelte.md): the bindings for components.
