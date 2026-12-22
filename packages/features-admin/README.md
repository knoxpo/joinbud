# @joinbud/features-admin

Client for the control plane of [@joinbud/features-server](https://github.com/knoxpo/joinbud/tree/main/packages/features-server), and a small React console that uses it.

```tsx
import { AdminError, createAdminClient } from '@joinbud/features-admin';
import { FeatureConsole } from '@joinbud/features-admin/ui';
import { createRoot } from 'react-dom/client';

const client = createAdminClient({
  baseUrl: '/api', // Where createFeaturesHandler is mounted, without /projects.
  scope: { project: 'shop', environment: 'production' },
  fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(10_000) }),
});

// From your own code or script.
try {
  const [newest] = await client.revisions();
  await client.createDraft(
    { ...newest?.content, 'app.home': { assign: 'modern' } },
    newest?.contentRevision ?? 0, // Refused if somebody published in the meantime.
  );
} catch (error) {
  if (error instanceof AdminError) console.error(error.status, error.code, error.issues);
  else throw error; // The control plane could not be reached.
}

// Or as a page.
createRoot(document.getElementById('root') as HTMLElement).render(
  <FeatureConsole client={client} />,
);
```

The client has one method for each route and needs no React. The console shows features, drafts with their differences, revisions, propagation, stale features and the audit log. It can evaluate a context, and has a form to kill or restore a feature, which asks for a reason and a confirmation.

## Limits

- The server decides what a caller may do. `can` only leaves out buttons that would be refused.
- The client adds no authentication. If you sign in with cookies, the handler must check the `Origin` header.
- Nothing is sent twice. After a lost connection, a status of 500 or more, or the code `unexpected`, it is unknown whether a change was made, so read the state first.
- Give `fetch` a timeout, as above. The console does one action at a time, except that an emergency does not wait for others. It needs the definitions and the revisions to show anything, so keep another way to call `client.emergency`.
- The console does not refresh by itself. It loads the state again after every action. If something was changed in the meantime, it says so and leaves the decision to you.
- A scope part or an identifier must not be empty, `.`, `..` or invalid Unicode, because a URL cannot carry them. The client refuses them with the code `invalid-path`.
- A new draft in the console starts from the current policies. Policies that no longer fit the definitions are left out and named. The table of changes shows them as removed.
- The console starts over when it gets another `client`. Create the client once, not during rendering.
- The console is a reference. It edits policies as JSON, shows the newest 100 revisions, starts the audit log with the newest 100 entries, and has no form for schedules or for a kill switch that lapses. The client has methods for those.
- The console has class names and no styles. `fixture/style.css` in the repository is an example.
- In a tenant scope, the console can only explore drafts, because it does not have the project's configuration.

`bun run test:browser` in the repository runs the console and a Labs settings page in Chrome. Its sign-in is a header that anybody can set. Do not copy that part.
