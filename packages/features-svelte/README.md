# @joinbud/features-svelte

Svelte stores for [`@joinbud/features`](../features) decisions. Not published.

```svelte
<script>
  import { featureStore } from '@joinbud/features-svelte';

  // A scope from `features.scope(...)`, or hydrated features.
  const { reader } = $props();
  const home = $derived(featureStore(reader, 'app.home'));
</script>

{#if $home.available && $home.value === 'modern'}
  <ModernHome />
{:else}
  <ClassicHome />
{/if}
```

- `featureStore(reader, key)` is a readable store of the decision. It changes when the value or the availability changes.
- Check `available` before activating anything. An unavailable feature holds its safe default.
- The store follows the reader it was created with. `$derived` creates another store when the component gets another reader, for example after a change of user.
- The caller creates and disposes the reader. The store never does.
- The package does not import Svelte. It follows the store contract, so `get` and `derived` from `svelte/store` accept it.
- `derived` over several stores runs once for each, so its arguments may mix new and old decisions. Read the reader inside it instead: `derived([a, b], () => reader.isEnabled('a') && reader.isEnabled('b'))`.

Svelte releases the subscription when a component unmounts, and at the end of a server render. It does not release it when a server render throws. Use one scope for each request and dispose it in a `finally` block, which drops whatever is left.

A revision on its own does not notify, so `$home.revision` may lag.

Licensed under either of [MIT](./LICENSE-MIT) or [Apache-2.0](./LICENSE-APACHE) at your option.
