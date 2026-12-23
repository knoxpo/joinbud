# @joinbud/gate-server

Hands the feature decisions of one server request to its client, without rules, reasons or private features. Used with [@joinbud/gate](https://github.com/knoxpo/joinbud/tree/main/packages/gate/core).

```ts
import { projectFeatures, serializeForHtml } from '@joinbud/gate-server';

const scope = features.scope(contextOf(request), { pinned: true });
const json = serializeForHtml(projectFeatures(scope, { audience: sessionLabel }));
const html = `<script type="application/json" id="features">${json}</script>`;
scope.dispose();
```

In the browser:

```ts
import { hydrateFeatures } from '@joinbud/gate/hydration';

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

## Control plane

Drafts, review, publication, rollback and an audit log for feature configuration. It runs inside your server, on your database and your sign-in. Nothing else depends on it. `joinbud gate serve` is a program with the same rules and HTTP interface, and a web console, storage and sign-in of its own.

```ts
import { createControlPlane } from '@joinbud/gate-server/control';
import { createFeaturesHandler } from '@joinbud/gate-server/handler';
import { memoryControlStore } from '@joinbud/gate-server/memory';
import { authorizeByRole } from '@joinbud/gate-server/roles';

const control = createControlPlane({
  store: memoryControlStore(), // Replace it with an adapter for your database.
  authorize: authorizeByRole((principal, scope) => rolesFromYourDatabase(principal.id, scope)),
  manifest: ({ project }) => (project === 'shop' ? definitions : undefined),
});
const handler = createFeaturesHandler({
  control,
  authenticate: (request) => userFromYourSession(request),
  basePath: '/api',
});
// GET /api/projects/shop/environments/production/config
```

- A draft holds the complete policies of the next revision. It is published only with the approval of somebody who did not write it, and only if no other content was published meanwhile.
- `emergency` switches a feature off without review. Publications and rollbacks keep the switch. Only another emergency action, or the time given for it, lifts it. If the feature has left the definitions, publications are refused until somebody lifts the switch.
- A rollback publishes earlier content as a new revision, so clients accept it.
- Schedules need a timer: call `control.runDue(scope)` from a cron job. The permission is checked again at that time.
- `propagation` counts the clients that reported the newest revision. Compare it with `publishedAtMs` to see how far a kill switch has spread. Reports come from clients and are not proof.

The host is responsible for these points:

- `authenticate` must check the `Origin` header if your callers sign in with cookies.
- `authorize` receives the scope from the URL. Decide there who may act in which tenant.
- `simulate` shows decisions, which reveal policy. In a tenant scope it also needs `read` in the project.
- `verifyAudit` finds changed, missing and inserted entries and revisions, and publications that differ from what was approved. It cannot find the removal of the newest entries, or entries with recomputed hashes from somebody who can write to the database. Keep the returned hash elsewhere to detect both.
- A database adapter must write a commit completely or not at all, and refuse a sequence number that exists. `checkControlStore` from `@joinbud/gate-server/testing` tests that.
- The memory store forgets everything when the process ends.
