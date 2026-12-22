# @joinbud/features-openfeature

[OpenFeature](https://openfeature.dev) providers backed by a [`@joinbud/features`](../features) engine. Not published. Install the SDK you use: `@openfeature/web-sdk` or `@openfeature/server-sdk`.

```ts
import { configured, createFeatures } from '@joinbud/features';
import { createServerProvider } from '@joinbud/features-openfeature/server';
import { OpenFeature } from '@openfeature/server-sdk';
import { definitions } from './features.js';

const engine = createFeatures({
  definitions,
  project: configured('shop'),
  environment: 'production',
});
await OpenFeature.setProviderAndWait(
  createServerProvider({
    engine,
    context: (of) => ({
      environment: 'production',
      nowMs: Date.now(),
      subjectId: of.targetingKey,
      // Turns dates into ISO text. Attributes that the definitions do not declare are ignored.
      attributes: JSON.parse(JSON.stringify(of)),
    }),
  }),
);
engine.apply(await loadConfiguration());

const client = OpenFeature.getClient();
await client.getBooleanValue('app.export', false, { targetingKey: 'u-1', plan: 'pro' });
```

`createWebProvider` from `@joinbud/features-openfeature/web` takes the same options.

## Results

| Decision                                                     | Reason            | Error code       | Value                |
| ------------------------------------------------------------ | ----------------- | ---------------- | -------------------- |
| Definition default, or a variant the client cannot run       | `DEFAULT`         |                  | The decision's value |
| Rule or preference                                           | `TARGETING_MATCH` |                  | The decision's value |
| Rollout                                                      | `SPLIT`           |                  | The decision's value |
| Static, override, enforced, environment or tenant assignment | `STATIC`          |                  | The decision's value |
| Unavailable, for example by a kill switch                    | `DISABLED`        |                  | The safe default     |
| No valid context, or a disposed engine                       | `ERROR`           |                  | The safe default     |
| Unknown key                                                  | `ERROR`           | `FLAG_NOT_FOUND` | The caller's default |
| Wrong type                                                   | `ERROR`           | `TYPE_MISMATCH`  | The caller's default |

- The SDKs return the caller's default whenever there is an error code. A denial therefore has none, so the provider never lets `getBooleanValue(key, true)` defeat a kill switch.
- A variant feature is a string flag. A JSON feature is an object flag, whatever its schema.
- `flagMetadata` has `status`, `available`, `reason`, `source`, `revision` and, for a rule, `ruleId`. After a failure it has only `status` and `available`.

## Context

Only your `context` function decides what the engine sees. Do not copy the environment, tenant or capabilities from OpenFeature fields, because calling code can set those.

If the function throws, or returns a context the engine refuses, every feature has its safe default. The error goes to the OpenFeature logger. In the browser the provider also has the status `ERROR` until a context change succeeds. The previous context does not stay in effect, because it may belong to another user.

## Limits

- The SDK itself returns the caller's default before a provider is ready, and when a `before` or `after` hook throws. Use `setProviderAndWait`, and pass the safe value as the default.
- The web provider reads the time only when the context changes. Call `OpenFeature.setContext` again when a window or an expiry may have passed.
- A web provider serves one domain. The SDK refuses a second one. Create a provider for each.
- Stored preferences and rollout assignments do not reach the engine through OpenFeature. Use a scope for them.
- The server provider emits no change events.
- Closing a provider does not dispose the engine.

Licensed under either of [MIT](./LICENSE-MIT) or [Apache-2.0](./LICENSE-APACHE) at your option.
