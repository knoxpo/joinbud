// A small application that follows JoinBud Gate. Open it with the address of a configuration and a
// key: http://localhost:5173/?url=…&key=…
import { configured, createFeatures, defineFeatures } from '@joinbud/gate';
import { connect, httpProvider } from '@joinbud/gate/providers';

const query = new URLSearchParams(location.search);
const url = query.get('url') ?? '';
const headers = { authorization: `Bearer ${query.get('key')}` };
const environment = 'production';

const engine = createFeatures({
  definitions: defineFeatures({
    'checkout.express': {
      kind: 'boolean',
      default: false,
      safeDefault: false,
      visibility: 'client-resolved',
    },
  }),
  project: configured('shop'),
  environment,
});
const client = `sample-${crypto.randomUUID()}`;
const connection = connect(
  engine,
  httpProvider({
    url,
    fetch: (address, init) =>
      fetch(address, {
        headers: { ...init.headers, ...headers },
        signal: AbortSignal.timeout(5_000),
      }),
  }),
  // The server answers 404 until something is published, so a long backoff would delay revision 1.
  { pollMs: 500, maxRetryMs: 1_000 },
);

const customers = Array.from({ length: 50 }, (_, i) => `customer-${i + 1}`);
function show() {
  const { state, revision } = connection.status;
  const express = customers.filter((subjectId) => {
    const scope = engine.scope({ environment, nowMs: Date.now(), subjectId });
    const on = scope.isEnabled('checkout.express');
    scope.dispose();
    return on;
  });
  const status = document.getElementById('status');
  if (status)
    status.textContent = `Revision ${revision ?? 'none'}: ${express.length} of ${customers.length} customers have express checkout.`;
  document
    .getElementById('customers')
    ?.replaceChildren(
      ...express.map((name) => Object.assign(document.createElement('li'), { textContent: name })),
    );
  // Tells the server which revision is in effect here.
  void fetch(new URL('reports', url), {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ client, state, ...(revision === undefined ? {} : { revision }) }),
  }).catch((error) => console.warn('Report failed', error));
}
connection.subscribe(show);
show();
