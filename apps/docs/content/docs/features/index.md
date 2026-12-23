# Features

JoinBud Features is a set of packages for feature flags: named switches and settings that your code reads and that a configuration can change without a new build. This page says what the packages do, when to use them, and which one you need.

## What it does

You define features in code, with a type and a default. An engine then decides the value of each feature for one user, one request and one moment. The decision can depend on:

- [conditions](targeting.md) such as country, plan or release channel, and percentage rollouts
- [who may set a value](authority.md): project policy, a tenant or the user
- other features, through dependencies and groups of which at most one is active
- the time, through windows, expiry dates and kill switches

::example features-quick-start#define

::example features-quick-start#read

Keys and values are typed from the definitions, so a misspelled key or a variant that does not exist is a compile error.

## What it does not need

- **No JoinBud framework.** `@joinbud/features` has no dependencies. Use it with any framework or with none.
- **No server.** An engine can work with the definitions alone. A configuration, if you want one, can be a file in your repository, a row in your database or the answer of your own endpoint.
- **No network and no clock.** The engine performs no I/O. You give it the configuration, the user and the time. The same inputs always give the same decision.

[Providers](providers.md) for remote configuration and a [control plane](control-plane.md) with reviews and an audit log are optional parts on top of the engine.

## When to use it

Use it to release a change to some people first, to switch off a part of your product without a deployment, to let tenants or users choose, or to keep several implementations behind one name.

You do not need it for a value that is the same for everyone and changes only with a deployment. A constant is simpler.

> A feature flag in a client is not an access control. Anyone can change what runs in their browser. The server must authorize every operation, whatever the flag says. See [Security](security.md).

## The packages

Everything except the engine is optional.

| Package                         | Use it to                                                              |
| ------------------------------- | ---------------------------------------------------------------------- |
| `@joinbud/features`             | Define and evaluate features                                           |
| `@joinbud/features-server`      | Send decisions from a server to its page, and run a control plane      |
| `@joinbud/features-admin`       | Call the control plane from code, or show its console                  |
| `@joinbud/features-cli`         | Check, compare and publish configuration files on the command line     |
| `@joinbud/features-react`       | Read features in [React](react.md)                                     |
| `@joinbud/features-angular`     | Read features in [Angular](angular.md)                                 |
| `@joinbud/features-vue`         | Read features in [Vue](vue.md)                                         |
| `@joinbud/features-svelte`      | Read features in [Svelte](svelte.md)                                   |
| `@joinbud/features-delta`       | Read features as [Delta signals](delta.md)                             |
| `@joinbud/features-joinbud`     | Guard routes and select services in [JoinBud applications](joinbud.md) |
| `@joinbud/features-openfeature` | Serve an application that uses the [OpenFeature](openfeature.md) API   |

## Next

- [Quick start](quick-start.md): two features, from definition to a targeted rollout.
- [How it works](how-it-works.md): the order in which a decision is made.
- [Installation](installation.md): packages and requirements.
- [Comparison](compared.md): next to LaunchDarkly, Unleash, Flagsmith and GrowthBook, and what it lacks.
- [Agent guide](agents.md): the rules in short, written for coding agents.
- [Performance](performance.md): what was measured, and how to repeat it.
