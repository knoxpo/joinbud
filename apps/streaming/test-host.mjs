import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { onActivate, onDispose, service } from '@joinbud/di';
import { createRequestScope, renderRequestStream } from '@joinbud/ssr/server';
import { createElement as h, Suspense, use } from 'react';

const runs = new Map(),
  web = typeof Bun !== 'undefined';
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function Late({ data }) {
  return h('strong', null, use(data));
}
function ShellError() {
  throw new Error('shell renderer failure');
}
function setup(name, signal) {
  const ready = deferred(),
    wait = deferred(),
    finalized = deferred(),
    activations = [];
  const subject = service(
    () => {
      onActivate(() => {
        activations.push('UI effect');
      });
      onDispose(() => finalized.resolve());
      return { name };
    },
    { name: 'User scope', providedIn: 'root' },
  );
  const owner = createRequestScope(signal);
  const identity = owner.injector.get(subject);
  const run = { ready, wait, finalized, owner, identity, activations, errors: [] };
  runs.set(name, run);
  const data = owner.load(async (signal) => {
    const onAbort = () => wait.reject(new Error('loader aborted'));
    signal.addEventListener('abort', onAbort, { once: true });
    ready.resolve();
    try {
      await wait.promise;
      return owner.injector.get(subject).name;
    } finally {
      await delay(5);
      assert.equal(owner.injector.get(subject), identity);
      signal.removeEventListener('abort', onAbort);
    }
  });
  // Mark rejection observed even if React never subscribes before shell abort.
  void data.catch(() => {});
  const tree = name.startsWith('pre')
    ? h(Late, { data })
    : name === 'shell-error'
      ? h(ShellError)
      : h(
          'main',
          null,
          h('h1', null, name),
          h(Suspense, { fallback: h('p', null, 'Loading') }, h(Late, { data })),
        );
  return { tree, owner, errors: run.errors };
}
let origin, stop;
if (web) {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 10,
    async fetch(request) {
      const { tree, owner, errors } = setup(new URL(request.url).pathname.slice(1), request.signal);
      try {
        return new Response(await renderRequestStream(owner, tree, (error) => errors.push(error)), {
          headers: { 'content-type': 'text/html' },
        });
      } catch {
        return new Response(null, { status: request.signal.aborted ? 499 : 500 });
      }
    },
  });
  origin = server.url.origin;
  stop = () => server.stop(true);
} else {
  const { pipeRequest } = await import('@joinbud/ssr/node');
  const server = createServer((req, res) => {
    const abort = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) abort.abort(new Error('request disconnected'));
    });
    const { tree, owner, errors } = setup(req.url.slice(1), abort.signal);
    res.setHeader('content-type', 'text/html');
    void pipeRequest(owner, tree, res, (error) => errors.push(error)).catch(() => {
      if (!res.destroyed) res.destroy();
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${server.address().port}`;
  stop = () =>
    new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
}
async function running(name) {
  for (let i = 0; i < 400; i++) {
    const run = runs.get(name);
    if (run) {
      await run.ready.promise;
      return run;
    }
    await delay(5);
  }
  throw new Error(`Request did not start ${name}`);
}
async function finished(run) {
  await Promise.race([
    run.finalized.promise,
    delay(3000, undefined, { ref: false }).then(() => {
      throw new Error('Scope survived stream');
    }),
  ]);
  assert.deepEqual(run.activations, []);
}
try {
  const outputs = ['alice', 'bob'].map((name) => fetch(`${origin}/${name}`).then((r) => r.text()));
  const [alice, bob] = await Promise.all([running('alice'), running('bob')]);
  assert.notEqual(alice.identity, bob.identity);
  assert.notEqual(alice.owner.injector, bob.owner.injector);
  bob.wait.resolve();
  const second = await outputs[1];
  assert.match(second, />bob</);
  assert(!second.includes('alice'));
  await finished(bob);
  assert.equal(alice.owner.signal.aborted, false);
  alice.wait.resolve();
  const first = await outputs[0];
  assert.match(first, />alice</);
  assert(!first.includes('bob'));
  await finished(alice);
  const lateResponse = await fetch(`${origin}/broken`);
  const broken = await running('broken');
  const reader = lateResponse.body.getReader(),
    decoder = new TextDecoder();
  let shell = decoder.decode((await reader.read()).value);
  assert.match(shell, /Loading/);
  assert(!broken.owner.signal.aborted);
  broken.wait.reject(new Error('late renderer failure'));
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    shell += decoder.decode(value);
  }
  assert(broken.errors.some((error) => String(error).includes('late renderer failure')));
  await finished(broken);
  const failing = fetch(`${origin}/shell-error`).then(
    (response) => response.status,
    () => 'rejected',
  );
  const shellError = await running('shell-error');
  const status = await failing;
  assert(status === 'rejected' || status >= 500, `shell error produced ${status}`);
  assert(shellError.errors.some((error) => String(error).includes('shell renderer failure')));
  await finished(shellError);
  const abort = new AbortController(),
    before = fetch(`${origin}/pre-shell`, { signal: abort.signal });
  void before.catch(() => {});
  const pre = await running('pre-shell');
  abort.abort();
  await assert.rejects(before);
  await finished(pre);
  const lateAbort = new AbortController(),
    partial = await fetch(`${origin}/post-shell`, { signal: lateAbort.signal });
  const post = await running('post-shell');
  await partial.body.getReader().read();
  lateAbort.abort();
  await finished(post);
  console.log(
    web ? `Bun ${Bun.version}` : `Node ${process.version}`,
    'verified isolated concurrent streams, slow owned loader cleanup, inactive effects, abort before/after shell, shell renderer failure and renderer failure after shell',
  );
} finally {
  await stop();
}
