# Quick start

This page defines two features, reads them, and then turns them on for some people with a configuration. The code is the checked example [First feature flags](/docs/examples/gate-quick-start). It runs without a framework and without a server.

## 1. Install

::pm add @joinbud/gate

With the [JoinBud CLI](../cli/gate.md), `joinbud gate init` writes a file for the definitions and a first configuration into your project.

## 2. Define the features

::example gate-quick-start#define

`app.export` is on or off. `app.home` selects one of two named implementations. Every feature has two values:

- `default` applies when nothing else assigns a value.
- `safeDefault` applies when the feature is unavailable, for example because it was switched off in an emergency.

`plan` is an attribute of your users that rules may refer to. The `id` names this set of definitions, and a configuration has to name the same one.

## 3. Read them

The engine holds the definitions and the configuration. A scope evaluates features for one user or one request:

::example gate-quick-start#read

The engine reads no clock, so you pass the time. No configuration has arrived yet, so both features have their default.

## 4. Follow changes

::example gate-quick-start#subscribe

The listener is not called at first. It runs when the value or the availability changes. An unavailable variant feature still has a value, its `safeDefault`, so check `available` before you activate anything.

## 5. Apply a configuration

A configuration is plain JSON. This one turns the export on for people with the `pro` plan and shows everyone the modern home page:

::example gate-quick-start#apply

`apply` validates the whole document before it takes effect. If anything is wrong, it returns the problems and the engine keeps the configuration it had. To load a configuration from an address and keep it current, see [Providers](providers.md).

## 6. Ask why

::example gate-quick-start#decision

`evaluate` returns the value together with its reason. [How it works](how-it-works.md#reasons) lists every reason.

## 7. Clean up

::example gate-quick-start#dispose

Dispose a scope when its user or request is gone. After that, reading a feature throws a `FeaturesError` with the code `disposed`. Only `getSnapshot` still answers, so that the last render of a user interface does not fail.

## Next

- [Definitions](definitions.md): all kinds of features, and features that depend on each other.
- [Targeting](targeting.md): conditions, rollouts and time windows.
- Read features in [React](react.md), [Angular](angular.md), [Vue](vue.md) or [Svelte](svelte.md).
- [Agent guide](agents.md): the same rules, written for coding agents.

A flag decides what your application shows. It does not protect anything: the server still has to authorize the export itself.
