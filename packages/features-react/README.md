# @joinbud/features-react

React bindings for [@joinbud/features](https://github.com/knoxpo/joinbud/tree/main/packages/features). A component reads a feature and renders again when its value or availability changes.

```tsx
import { createFeatures, defineFeatures } from '@joinbud/features';
import { createFeatureBindings } from '@joinbud/features-react';
import { createRoot } from 'react-dom/client';

const definitions = defineFeatures({
  'app.export': { kind: 'boolean', default: true, safeDefault: false },
});
const { FeaturesProvider, useFeature } = createFeatureBindings(definitions);

function ExportButton() {
  const { available, value } = useFeature('app.export');
  return available && value ? <button type="button">Export</button> : null;
}

const scope = createFeatures({ definitions }).scope({
  environment: 'production',
  nowMs: Date.now(),
});
createRoot(document.getElementById('root') as HTMLElement).render(
  <FeaturesProvider features={scope}>
    <ExportButton />
  </FeaturesProvider>,
);
```

`features` accepts a scope or the result of `hydrateFeatures`. On a server, create one scope per request with `{ pinned: true }`, so that the page and the decisions you send with it agree while configuration changes. [@joinbud/features-server](https://github.com/knoxpo/joinbud/tree/main/packages/features-server) shows how its decisions reach the browser.

## Limits

- You create and dispose the scope. Unmount the components, or pass another reader, before you dispose it.
- The provider refuses a reader made from a manifest with another id.
- After `hydrateFeatures`, call `follow` or `update` from an effect, not right after `hydrateRoot`. The provider must have rendered first. A Suspense boundary that hydrates later starts from the decisions of the server and then changes.
- Keep the provider outside Suspense boundaries that hydrate late. It remembers the decisions of its first render for hydration.
- `revision` and `reason` do not cause a render, so they may lag. Use `scope.evaluate` to read them.
- The hook needs client components. In a React Server Component, read the scope directly.
