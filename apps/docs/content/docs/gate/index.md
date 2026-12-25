# Gate

JoinBud Gate is a set of packages for feature flags: named switches and settings that your code reads and that a configuration can change without a new build. This page says what the packages do, when to use them, and which one you need.

## What it does

You define features in code, with a type and a default. An engine then decides the value of each feature for one user, one request and one moment. The decision can depend on:

- [conditions](targeting.md) such as country, plan or release channel, and percentage rollouts
- [who may set a value](authority.md): project policy, a tenant or the user
- other features, through dependencies and groups of which at most one is active
- the time, through windows, expiry dates and kill switches

::example gate-quick-start#define

::example gate-quick-start#read

Keys and values are typed from the definitions, so a misspelled key or a variant that does not exist is a compile error.

## What it does not need

- **No JoinBud framework.** `@joinbud/gate` has no dependencies. Use it with any framework or with none.
- **No server.** An engine can work with the definitions alone. A configuration, if you want one, can be a file in your repository, a row in your database or the answer of your own endpoint.
- **No network and no clock.** The engine performs no I/O. You give it the configuration, the user and the time. The same inputs always give the same decision.

[Providers](providers.md) for remote configuration and a [control plane](control-plane.md) with reviews and an audit log are optional parts on top of the engine.

## When to use it

Use it to release a change to some people first, to switch off a part of your product without a deployment, to let tenants or users choose, or to keep several implementations behind one name.

You do not need it for a value that is the same for everyone and changes only with a deployment. A constant is simpler.

> A feature flag in a client is not an access control. Anyone can change what runs in their browser. The server must authorize every operation, whatever the flag says. See [Security](security.md).

## The packages

Everything except the engine is optional.

```layers How the packages fit together
# Management | Optional: change features while the application runs
- [Server with a console](self-hosting.md#the-joinbud-gate-server): One program to manage features in the browser
- [Admin client](admin.md): A typed client for the control plane, and a plain React console
- [Labs](labs.md): Lets users switch chosen features on or off for themselves
- [Command line](cli.md): Checks, compares and publishes configuration files
- [Control plane](control-plane.md): Drafts, reviews, publication, rollback and an audit log
# Integrations | Optional: install only the one you use
- [React](react.md): Hooks that read features in components
- [Angular](angular.md): Features as Angular signals
- [Vue](vue.md): Features as Vue refs
- [Svelte](svelte.md): Features as Svelte stores
- [Delta](delta.md): Features as Delta signals
- [JoinBud](joinbud.md): Route guards, and services selected by a feature
- [OpenFeature](openfeature.md): Serves an application that uses the OpenFeature API
# * @joinbud/gate | The engine, without dependencies
- [Definitions](definitions.md): Which features exist, with their types and defaults
- [Rules and rollouts](targeting.md): Conditions, stable percentages and time windows
- [Authority](authority.md): Who may set a value, and what always wins
- [Dependencies](definitions.md#relations-between-features): Prerequisites, and groups with at most one active feature
- [Snapshots and subscriptions](how-it-works.md#subscriptions): Listeners run only when a value or its availability changes
- [Module loading](orchestration.md): Loads only the implementation that was selected
# Configuration | Optional: without one, features have their defaults
- [File or object](configuration.md): A JSON document from your repository or your own code
- [Remote provider](providers.md): Your endpoint, with retries, a cache and a status
- [Tenant settings](tenants.md): One configuration for each tenant
- [Server decisions](server.md): The decisions of one request, sent with its page
```

| Package                     | Use it to                                                              |
| --------------------------- | ---------------------------------------------------------------------- |
| `@joinbud/gate`             | Define and evaluate features                                           |
| `@joinbud/gate-server`      | Send decisions from a server to its page, and run a control plane      |
| `@joinbud/gate-admin`       | Call the control plane from code, or show its console                  |
| `@joinbud/gate-react`       | Read features in [React](react.md)                                     |
| `@joinbud/gate-angular`     | Read features in [Angular](angular.md)                                 |
| `@joinbud/gate-vue`         | Read features in [Vue](vue.md)                                         |
| `@joinbud/gate-svelte`      | Read features in [Svelte](svelte.md)                                   |
| `@joinbud/gate-delta`       | Read features as [Delta signals](delta.md)                             |
| `@joinbud/gate-joinbud`     | Guard routes and select services in [JoinBud applications](joinbud.md) |
| `@joinbud/gate-openfeature` | Serve an application that uses the [OpenFeature](openfeature.md) API   |

## Next

- [Quick start](quick-start.md): two features, from definition to a targeted rollout.
- [How it works](how-it-works.md): the order in which a decision is made.
- [Installation](installation.md): packages and requirements.
- [Set up the admin server](setup.md): start the server, configure a project and connect your application.
- [Self-hosting](self-hosting.md): from a file to a server with a web console.
- [Comparison](compared.md): next to LaunchDarkly, Unleash, Flagsmith and GrowthBook, and what it lacks.
- [Agent guide](agents.md): the rules in short, written for coding agents.
- [Performance](performance.md): what was measured, also next to other SDKs, and how to repeat it.
