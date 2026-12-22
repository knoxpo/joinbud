# @joinbud/features-server

Hands the feature decisions of one server request to its client, without rules, reasons or private features. Used with [@joinbud/features](https://github.com/knoxpo/joinbud/tree/main/packages/features).

```ts
import { projectFeatures, serializeForHtml } from '@joinbud/features-server';

const scope = features.scope(contextOf(request), { pinned: true });
const json = serializeForHtml(projectFeatures(scope, { audience: sessionLabel }));
const html = `<script type="application/json" id="features">${json}</script>`;
scope.dispose();
```

In the browser:

```ts
import { hydrateFeatures } from '@joinbud/features/hydration';

const text = document.getElementById('features')?.textContent ?? '';
const features = hydrateFeatures(definitions, JSON.parse(text), {
  environment: 'production',
  audience: sessionLabel,
});
```

- Only features marked `client-resolved` or `server-resolved` are included. Unmarked features are private.
- The projection names the user's tenant, if any. Pass the same `tenantId` to `hydrateFeatures`, and hydrate again when the tenant changes.
- A page that contains a projection belongs to one user. Do not cache it for others.
- `clientConfig` removes private policies from configuration that a client evaluates itself. What remains, including its rules, is public.
- A client's decisions are hints for its interface. Authorize every operation on the server.
