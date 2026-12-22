// Browser side of the sample shop. The address says who looks at what:
// `?user=rita` opens the console, with `&tenant=acme` that of a tenant, and
// `?user=uma&tenant=acme` the settings of a customer.
import { rolePermissions } from '@joinbud/features-server/roles';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createAdminClient } from '../src/index.ts';
import { FeatureConsole } from '../src/ui.tsx';
import { LabsPage, openShop } from './labs.tsx';
import { demoUserHeader, scope, staff } from './shop.ts';

const query = new URLSearchParams(location.search);
const user = query.get('user') ?? 'dana';
/** DEMONSTRATION ONLY, see demoUserHeader. */
const send = (url: string, init: RequestInit) => {
  const headers = new Headers(init.headers);
  headers.set(demoUserHeader, user);
  return fetch(url, { ...init, headers });
};
const roles = staff[user];
const tenantId = query.get('tenant');
const client = createAdminClient({
  baseUrl: '/api',
  scope: roles && tenantId ? { ...scope, tenantId } : scope,
  fetch: send,
});
const page = roles ? (
  <FeatureConsole
    client={client}
    can={(permission) => roles.some((role) => rolePermissions[role].includes(permission))}
  />
) : (
  <LabsPage {...(await openShop(client, send, user, tenantId ?? ''))} send={send} />
);
createRoot(document.getElementById('root') as HTMLElement).render(<StrictMode>{page}</StrictMode>);
Object.assign(globalThis, { featuresAdmin: true });
