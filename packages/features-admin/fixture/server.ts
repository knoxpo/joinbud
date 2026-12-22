// Server of the sample shop: the control plane with a memory store, and stored preferences.
import type { IncomingMessage } from 'node:http';
import { createControlPlane, type Permission } from '@joinbud/features-server/control';
import { createFeaturesHandler } from '@joinbud/features-server/handler';
import { memoryControlStore } from '@joinbud/features-server/memory';
import { authorizeByRole } from '@joinbud/features-server/roles';
import type { Plugin } from 'vite';
import { definitions, demoUserHeader, staff } from './shop.ts';

const byRole = authorizeByRole(({ id }) => (Object.hasOwn(staff, id) ? (staff[id] ?? []) : []));
const forCustomers: readonly Permission[] = ['client', 'report'];

/** Everything the shop stores, and a Vite plugin that serves it. */
export function createShopServer(): Plugin {
  const handler = createFeaturesHandler({
    control: createControlPlane({
      store: memoryControlStore(),
      authorize: (principal, permission, scope) =>
        forCustomers.includes(permission) || byRole(principal, permission, scope),
      manifest: ({ project, environment }) =>
        project === 'shop' && environment === 'production' ? definitions : undefined,
    }),
    // DEMONSTRATION ONLY, see demoUserHeader.
    authenticate: (request) => {
      const id = request.headers.get(demoUserHeader);
      return id ? { id } : null;
    },
    basePath: '/api',
    onError: console.error,
  });

  // The first customer chose a feature on a tablet with a pen some time ago.
  const preferences = new Map<string, unknown>([['uma', { 'app.sketch': true }]]);
  async function answerPreferences(request: Request): Promise<Response> {
    // The user comes from the authentication, never from the address or the body.
    const user = request.headers.get(demoUserHeader);
    if (!user) return new Response(null, { status: 401 });
    if (request.method === 'PUT') {
      preferences.set(user, await request.json());
      return new Response(null, { status: 204 });
    }
    return Response.json(preferences.get(user) ?? {});
  }

  return {
    name: 'sample-shop',
    configureServer(server) {
      server.middlewares.use(async (message, response, next) => {
        const path = message.url ?? '';
        const answer = path.startsWith('/api/')
          ? handler
          : path === '/preferences'
            ? answerPreferences
            : undefined;
        if (!answer) return next();
        try {
          const result = await answer(await toRequest(message));
          response.writeHead(result.status, Object.fromEntries(result.headers));
          response.end(await result.text());
        } catch (error) {
          next(error);
        }
      });
    },
  };
}

async function toRequest(message: IncomingMessage): Promise<Request> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of message) chunks.push(chunk);
  const { method = 'GET' } = message;
  return new Request(`http://127.0.0.1${message.url}`, {
    method,
    headers: Object.entries(message.headers).flatMap(([name, value]): [string, string][] =>
      typeof value === 'string' ? [[name, value]] : [],
    ),
    ...(method === 'GET' ? {} : { body: Buffer.concat(chunks) }),
  });
}
