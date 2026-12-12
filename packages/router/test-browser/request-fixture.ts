import { token } from '@joinbud/di';
import { createRouteMatcher, defineRoutes } from '../dist/index.js';
import { handleRouteData, prepareRouteDocument, type RouteServerOptions } from '../dist/server.js';

const viewer = token<string>('Server-only identity');
let resolutions = 0;
export function resolvedDocuments() {
  return resolutions;
}
const matcher = createRouteMatcher(
  defineRoutes([
    {
      id: 'invoice',
      path: 'wire/:id',
      canMatch: [(ctx) => ctx.route.params.id !== 'conflict'],
      canActivate: [
        (ctx) => ctx.injector.get(viewer) !== 'guest' && ctx.route.params.id !== 'denied',
      ],
      resolve: {
        title: (ctx) => {
          resolutions++;
          return `${ctx.injector.get(viewer)} invoice ${ctx.route.params.id}`;
        },
        secret: () => 'private-resolver-output',
      },
    },
    {
      id: 'alternate',
      path: 'wire/:id',
      canActivate: [(ctx) => ctx.injector.get(viewer) !== 'guest'],
      resolve: {
        title: () => {
          resolutions++;
          return 'alternate';
        },
      },
    },
  ]),
  { rootId: 'wire' },
);
const config: RouteServerOptions = {
  generation: 'wire-1',
  providers: (request) => [
    {
      provide: viewer,
      useValue: request.headers
        .get('cookie')
        ?.split(';')
        .some((c) => c.trim() === 'fixtureViewer=sam')
        ? 'sam'
        : 'guest',
    },
  ],
  selectData: (row) => ({ title: String(row.data.title) }),
};
function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
export async function wireRequest(request: Request) {
  if (new URL(request.url).pathname === '/wire-data')
    return handleRouteData(request, matcher, config);
  const doc = await prepareRouteDocument(request, matcher, config);
  if (doc instanceof Response) return doc;
  try {
    const html = await Bun.file(new URL('wire.html', import.meta.url)).text();
    const title = String(doc.transfer.routes[0].data.title);
    const transfer = JSON.stringify(doc.transfer).replaceAll('<', '\\u003c');
    return new Response(
      html
        .replace('Invoice title from server', () => escapeHtml(title))
        .replace('"JOINBUD_ROUTE_TRANSFER"', () => transfer),
      { headers: { 'content-type': 'text/html', 'cache-control': 'private,no-store' } },
    );
  } finally {
    doc.close();
  }
}
