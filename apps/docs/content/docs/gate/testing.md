# Testing

This page shows how to test code that depends on features: with forced values, with a real configuration and with a clock you control. The code is the checked example [Forcing features in tests](/docs/examples/gate-testing).

## Pass the features in

Let your code take a `FeatureReader`. A scope is one, and so are the features that a client [gets from its server](server.md):

::example gate-testing#code

## Force values

`createTestFeatures` creates an engine and a scope that share nothing with other tests:

::example gate-testing#force

- `values` is typed. A wrong key or value is a compile error, and also refused at run time.
- Features you do not force have their `default`.
- The environment is always `test`, and the time is 0 unless `context` sets another.
- It works with every test runner, and there is no global state to reset.

Test both sides of a feature for as long as both exist in the code, and also the case in which it is unavailable.

## What still applies

Forced values replace the assignment of a value and nothing else:

::example gate-testing#rules-hold

If a test needs a feature, force its prerequisites and pass the capabilities too. When a forced value does not show, `scope.explain(key)` tells you which step denied it.

## Test your policy

`createTestFeatures` has no configuration, so rules, windows, eligibility and kill switches do not take part. To test those, create an engine the way your application does:

::example gate-testing#policy

The scope never reads the system clock, so there are no timers to fake.

To test a configuration file before you publish it, use `validateConfig` from [`@joinbud/gate/schema`](configuration.md#validate-a-document-yourself), or the [command line](cli.md). A [JoinBud Gate server](self-hosting.md#test-before-you-publish) keeps tests for each environment and checks them with every draft.

## Test reactions

Listeners run before the call that caused the change returns:

::example gate-testing#change

## Overrides in development

`createTestFeatures` uses the `overrides` option of `createFeatures`. You can use it in a development build too. It is accepted only for the environments `development`, `local` and `test`. In any other, `createFeatures` throws a `FeaturesError` with the code `overrides-forbidden`.
