import { expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { createAdminClient } from './index.ts';
import { FeatureConsole } from './ui.tsx';

test('the console renders on a server, where it does not send anything', () => {
  let requests = 0;
  const client = createAdminClient({
    baseUrl: '/api',
    scope: { project: 'shop', environment: 'production', tenantId: '<acme>' },
    fetch: async () => {
      requests++;
      return Response.json({});
    },
  });
  const html = renderToString(<FeatureConsole client={client} />).replaceAll('<!-- -->', '');
  expect(html).toContain('<h2>Features of shop, production, tenant &lt;acme&gt;</h2>');
  expect(html).toMatch(/<p role="status"[^>]*>Loading\.<\/p>/);
  expect(requests).toBe(0);
});
