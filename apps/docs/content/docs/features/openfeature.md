# OpenFeature

[OpenFeature](https://openfeature.dev) is a vendor-neutral API for reading feature flags. This page shows how to put a `@joinbud/features` engine behind it, for code that already uses OpenFeature or that must not depend on one flag system.

If nothing in your application needs OpenFeature, use a scope or the bindings of your framework. They check keys and values when you compile, which OpenFeature does not.

## Install

In a browser:

::pm add @joinbud/features @joinbud/features-openfeature @openfeature/core @openfeature/web-sdk

On a server:

::pm add @joinbud/features @joinbud/features-openfeature @openfeature/core @openfeature/server-sdk

## In a browser

The code of this section is in [OpenFeature provider for browsers](/docs/examples/features-openfeature-web). Create an engine as usual. OpenFeature adds nothing to it:

::example features-openfeature-web#engine

`createWebProvider` connects it to the SDK:

::example features-openfeature-web#provider

The provider holds one scope, which follows the context of OpenFeature. Components and other code read flags through a client:

::example features-openfeature-web#read

When the engine gets a new configuration, the provider emits `PROVIDER_CONFIGURATION_CHANGED` with the keys whose value or availability changed:

::example features-openfeature-web#changes

Set the context again when the user changes:

::example features-openfeature-web#user

The provider reads the time only at that moment. Set the context again when a time window or an expiry may have passed.

The SDK refuses to use one web provider for two domains, because the context of the second would replace that of the first. Create a provider for each domain. They can share an engine.

## On a server

The code of this section is in [OpenFeature provider for servers](/docs/examples/features-openfeature-server).

::example features-openfeature-server#provider

`createServerProvider` creates a scope for every evaluation and disposes it afterwards, so concurrent requests cannot see each other's context. Pass the user with each call, or set the context of a client that belongs to the request:

::example features-openfeature-server#read

Two evaluations of one request may use two different configurations when a new one arrives between them. If a page needs one consistent set of decisions, or sends them to a browser, use a pinned scope. See [Server](server.md).

## Map the context

Your `context` function builds the context that the engine evaluates with. Nothing else of the OpenFeature context reaches the engine.

- Set `environment` yourself.
- Find the tenant and the capabilities in your own session or records. Any code that calls OpenFeature can put any value into its context.
- Copy only the attributes that your definitions declare. The engine ignores others. Attributes must be plain JSON, so turn a `Date` into text or a number.

When the function throws, or returns a context that the engine refuses, every feature has its safe default with the reason `ERROR`. The error goes to the logger of OpenFeature. In the browser the provider also has the status `ERROR` until a context change succeeds, and `setProviderAndWait` rejects if the first context fails. Catch that, so that your application still starts. The provider does not keep the previous context, because that may belong to another user.

## Availability has no error code

A feature that is unavailable, for example because of a kill switch, has the reason `DISABLED`, its safe default, and no error code:

::example features-openfeature-web#denied

This is on purpose. Whenever there is an error code, the SDKs return the default of the caller. `getBooleanValue('shop.express', true)` would then turn on what the kill switch turned off.

Only mistakes in the calling code have an error code:

::example features-openfeature-server#mistakes

| Decision                                                           | Reason            | Error code       | Value                 |
| ------------------------------------------------------------------ | ----------------- | ---------------- | --------------------- |
| Default of the definition, or a variant the client cannot run      | `DEFAULT`         |                  | Value of the decision |
| Rule                                                               | `TARGETING_MATCH` |                  | Value of the decision |
| Rollout                                                            | `SPLIT`           |                  | Value of the decision |
| Static value, override, `enforce`, or `assign` for all or a tenant | `STATIC`          |                  | Value of the decision |
| Unavailable                                                        | `DISABLED`        |                  | Safe default          |
| No valid context, or a disposed engine                             | `ERROR`           |                  | Safe default          |
| Key that is not defined                                            | `ERROR`           | `FLAG_NOT_FOUND` | Default of the caller |
| Method of the wrong type                                           | `ERROR`           | `TYPE_MISMATCH`  | Default of the caller |

To tell a denial from a value, read `flagMetadata.available`. `flagMetadata` also has `status`, `reason`, `source`, `revision` and, for a rule, `ruleId`. In the row without a valid context it has only `status` and `available`. With an error code it is empty, so `available` is undefined.

## Which method for which kind

| Kind of feature       | Method            |
| --------------------- | ----------------- |
| `boolean`             | `getBooleanValue` |
| `string` or `variant` | `getStringValue`  |
| `number`              | `getNumberValue`  |
| `json`                | `getObjectValue`  |

A JSON feature is an object flag whatever its schema is. The type you give to `getObjectValue` is not checked.

## What is not passed through

- **Preferences and stored rollout assignments.** The providers do not give them to the engine. Use a scope for [Labs](labs.md) and for experiments with stored assignments.
- **Changes on a server.** The server provider emits no events.
- **Tracking.** The providers do not implement `track`, so tracking calls do nothing.
- **Explanations and the revision of a tenant's configuration.** Use `scope.explain(key)` and `scope.evaluate(key)`.

## Clean up

Closing OpenFeature releases the scope of the web provider. The engine is yours to dispose:

::example features-openfeature-web#end

## Limits

- Until a provider is ready, and when a `before` or `after` hook throws, the SDK itself returns the default of the caller. The provider cannot prevent that. Wait for `setProviderAndWait`, and always pass the safe value as the default.
- A flag in the browser is not an access control. Anybody can change what runs there. The server must authorize every operation.
- Never use a flag value alone to authorize a request on the server either. Check the permissions of the user.
