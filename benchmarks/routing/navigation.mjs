import { heapStats } from 'bun:jsc';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createInjector, onDispose, service } from '../../packages/di/dist/index.js';
import {
  createMemoryLocation,
  createNavigation,
  createRouteMatcher,
  defineRoutes,
} from '../../packages/router/dist/index.js';
import { handleRouteData, prepareRouteDocument } from '../../packages/router/dist/server.js';

const mode = process.argv[2];
assert(['eager', 'lazy'].includes(mode));
const now = Bun.nanoseconds;
const turn = () => new Promise((resolve) => setImmediate(resolve));
const root = createInjector(),
  location = createMemoryLocation('/');
let stages,
  created = 0,
  disposed = 0,
  deny = false,
  definitions = 0,
  renderImports = 0;
const draft = service(
  () => {
    created++;
    onDispose(() => {
      disposed++;
    });
    return { note: '' };
  },
  { name: 'order draft', providedIn: null },
);
const guarded = {
  draft,
  enter: async (ctx) => {
    const start = now();
    await Promise.resolve();
    assert(!ctx.abortSignal.aborted);
    stages.enterNs += now() - start;
    stages.enters++;
    return true;
  },
  leave: async (ctx) => {
    const start = now();
    await Promise.resolve();
    assert(ctx.current.params.orderId);
    stages.leaves++;
    stages.leaveNs += now() - start;
    return !deny;
  },
  data: async (ctx) => {
    const start = now();
    ctx.injector.get(draft);
    await Promise.resolve();
    stages.resolves++;
    stages.resolverNs += now() - start;
    return `${ctx.route.params.account}:${ctx.route.params.orderId}`;
  },
  view: () => component(),
};
let loadedView;
async function component() {
  if (!loadedView) {
    const start = now();
    loadedView = (await import('./view.mjs')).default;
    stages.viewLoadNs += now() - start;
    renderImports++;
  }
  return loadedView;
}
async function feature() {
  const start = now();
  const child = (await import('./feature.mjs')).declarations(guarded);
  stages.definitionLoadNs += now() - start;
  definitions++;
  return child;
}
function counters() {
  return {
    enterNs: 0,
    leaveNs: 0,
    resolverNs: 0,
    definitionLoadNs: 0,
    viewLoadNs: 0,
    enters: 0,
    leaves: 0,
    resolves: 0,
  };
}
stages = counters();
const setupStart = now();
const children = mode === 'eager' ? { children: await feature() } : { loadChildren: feature };
if (mode === 'eager') await component();
const matcher = createRouteMatcher(
  defineRoutes([
    { id: 'account', path: 'accounts/:account', ...children },
    { id: 'inspector', path: 'inspect', outlet: 'inspector' },
  ]),
  { rootId: 'orders' },
);
const nav = createNavigation(matcher, { injector: root, location });
const setup = { totalNs: now() - setupStart, ...stages };
const weakDrafts = [];
async function visit(id) {
  stages = counters();
  const start = now();
  const result = await nav.navigate(`/accounts/a/orders/${id}`);
  const published = now();
  assert.equal(result.status, 'committed');
  const frame = [...result.snapshot.routes.values()].at(-1);
  assert.equal(frame.match.route.id, 'order');
  assert.equal(frame.match.params.account, 'a');
  assert.equal(frame.data.label, `a:${id}`);
  assert.equal(location.current().href, `/accounts/a/orders/${id}`);
  const record = frame.injector.get(draft);
  weakDrafts.push(new WeakRef(record));
  record.note = `draft-${id}`;
  const render = await frame.match.route.loadComponent();
  assert.equal(render(frame.data.label), `Order detail — a:${id}`);
  assert.equal(stages.enters, 1);
  assert.equal(stages.resolves, 1);
  return { id, totalNs: published - start, withViewNs: now() - start, ...stages };
}
const cold = await visit(1);
const warm = [];
for (let id = 2; id <= 21; id++) {
  const row = await visit(id);
  assert.equal(row.leaves, 1);
  warm.push(row);
}
assert.equal(definitions, 1);
assert.equal(renderImports, 1);
async function denial() {
  const prior = nav.current(),
    entry = location.current();
  stages = counters();
  deny = true;
  const start = now();
  const result = await nav.navigate('/accounts/a/orders/denied');
  const totalNs = now() - start;
  assert.equal(result.status, 'denied');
  assert.equal(nav.current(), prior);
  assert.deepEqual(location.current(), entry);
  assert.equal([...prior.routes.values()].at(-1).injector.get(draft).note, 'draft-21');
  assert.equal(stages.leaves, 1);
  assert.equal(stages.enters, 0);
  assert.equal(stages.resolves, 0);
  deny = false;
  return { totalNs, ...stages };
}
const cancelled = await denial();
// B-OUTLET: open and close a named outlet while the primary order owner stays committed.
async function outlet() {
  const owner = [...nav.current().routes.values()].at(-1).injector;
  const rows = [];
  for (let i = 0; i < 10; i++) {
    stages = counters();
    const openStart = now();
    const opened = await nav.navigate(
      await matcher.outletHref(nav.current().plan, null, 'inspector', ['inspect']),
    );
    const openNs = now() - openStart;
    assert.equal(opened.status, 'committed');
    assert(opened.snapshot.plan.get('inspector'));
    const closeStart = now();
    const closed = await nav.navigate(
      await matcher.outletHref(nav.current().plan, null, 'inspector', null),
    );
    const closeNs = now() - closeStart;
    assert.equal(closed.status, 'committed');
    assert.equal(closed.snapshot.plan.get('inspector'), undefined);
    assert.equal(location.current().href, '/accounts/a/orders/21');
    const frame = [...closed.snapshot.routes.values()].at(-1);
    assert.equal(frame.injector, owner);
    assert.equal(frame.injector.get(draft).note, 'draft-21');
    rows.push({ openNs, closeNs, ...stages });
  }
  return rows;
}
const outlets = await outlet();
nav.dispose();
root.dispose();
assert.equal(created, 21);
assert.equal(disposed, created);

// The Server Web Request boundary excludes sockets, HTML rendering and client hydration.
stages = counters();
const options = {
  generation: 'route-bench-v1',
  selectData: (frame) => (frame.match.route.id === 'order' ? { label: frame.data.label } : {}),
};
const url = 'http://route.test/accounts/b/orders/22';
const webStart = now();
const doc = await prepareRouteDocument(new Request(url), matcher, options);
assert(!(doc instanceof Response));
const transfer = doc.transfer;
doc.close();
const documentNs = now() - webStart;
assert.equal(transfer.routes.at(-1).data.label, 'b:22');
const body = {
  protocol: 1,
  rootId: 'orders',
  generation: options.generation,
  href: '/accounts/b/orders/22',
  instanceKeys: transfer.routes.map((r) => r.instanceKey),
};
const postStart = now();
const response = await handleRouteData(
  new Request('http://route.test/data', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }),
  matcher,
  options,
);
assert.equal(response.status, 200);
const payload = await response.text();
const dataNs = now() - postStart;
const responseTransfer = JSON.parse(payload).transfer;
assert.deepEqual(responseTransfer, JSON.parse(JSON.stringify(transfer)));
assert.equal(created, 23);
assert.equal(disposed, 23);

// B-ROUTE-SSR: stream a routed HTML document from prepareRouteDocument through a Web Response,
// releasing the request owners when the stream completes. Timings end when the reader has
// received the full document; firstByteNs marks the shell chunk.
const encoder = new TextEncoder(),
  decoder = new TextDecoder();
async function streamDocument(id) {
  const start = now();
  const prepared = await prepareRouteDocument(
    new Request(`http://route.test/accounts/b/orders/${id}`),
    matcher,
    options,
  );
  assert(!(prepared instanceof Response));
  const preparedNs = now() - start;
  const frame = [...prepared.snapshot.routes.values()].at(-1);
  assert.equal(frame.match.route.id, 'order');
  const body = new ReadableStream({
    async start(controller) {
      try {
        controller.enqueue(
          encoder.encode('<!doctype html><html><head><title>Order</title></head><body><main>'),
        );
        const render = await frame.match.route.loadComponent();
        controller.enqueue(encoder.encode(`<h1>${render(frame.data.label)}</h1></main>`));
        const transfer = JSON.stringify(prepared.transfer).replaceAll('<', '\\u003c');
        controller.enqueue(
          encoder.encode(
            `<script type="application/json" id="route-transfer">${transfer}</script></body></html>`,
          ),
        );
        controller.close();
      } catch (error) {
        controller.error(error);
      } finally {
        prepared.close();
      }
    },
  });
  const response = new Response(body, {
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
  const reader = response.body.getReader();
  let html = '',
    chunks = 0,
    firstByteNs;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    firstByteNs ??= now() - start;
    chunks++;
    html += decoder.decode(value, { stream: true });
  }
  html += decoder.decode();
  const documentNs = now() - start;
  assert.equal(chunks, 3);
  assert(html.endsWith('</html>'));
  assert(html.includes(`<h1>Order detail — b:${id}</h1>`));
  const json = html.match(/id="route-transfer">(.*)<\/script>/)[1];
  assert.equal(JSON.parse(json).routes.at(-1).data.label, `b:${id}`);
  return { id, preparedNs, firstByteNs, documentNs, bytes: Buffer.byteLength(html), html };
}
const ssrRows = [];
for (let id = 30; id < 40; id++) ssrRows.push(await streamDocument(id));
assert.equal(created, 33);
assert.equal(disposed, 33);
const ssrDigest = createHash('sha256')
  .update(JSON.stringify(ssrRows.map((r) => r.html)))
  .digest('hex');
const ssr = ssrRows.map(({ html, ...row }) => row);
for (let i = 0; i < 3; i++) {
  await turn();
  Bun.gc(true);
}
const retained = weakDrafts.filter((ref) => ref.deref() !== undefined).length;
const heapAfterGcBytes = heapStats().heapSize;
const digest = createHash('sha256')
  .update(JSON.stringify([cold.id, warm.map((r) => r.id), transfer]))
  .digest('hex');
console.log(
  JSON.stringify({
    setup,
    cold,
    warm,
    cancelled,
    outlets,
    server: { documentNs, dataNs, bytes: Buffer.byteLength(payload) },
    ssr,
    ssrDigest,
    owners: {
      created,
      disposed,
      weakClientObjects: weakDrafts.length,
      liveAfterGc: retained,
      heapAfterGcBytes,
    },
    digest,
  }),
);
