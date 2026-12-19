import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { appendFile, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import { createClient, createHttpTransport } from '@joinbud/native-api';
import { apiRoutes } from './src/contracts.ts';
import { fixtureAuditor, fixtureReader } from './src/orders.ts';

const secret = 'stage3-fixture-runtime-secret';
const resultDirectory = join('.joinbud', 'native-server');
const pointer = join(resultDirectory, 'current.json');
const current = await readFile(pointer, 'utf8');
const { generation } = JSON.parse(current);
const cargoGraph = await readFile(join(resultDirectory, generation, 'cargo-tree.txt'), 'utf8');
assert.match(cargoGraph, /\baxum v\d/);
assert.doesNotMatch(cargoGraph, /\b(?:gpui[\w_-]*|joinbud-native-host) v\d/i);
const workerPath = join(resultDirectory, generation, 'worker.cjs');
const worker = await readFile(workerPath);
assert(worker.includes('STAGE3_SERVER_ONLY_REPORT_IMPLEMENTATION'));
assert(!worker.includes(secret));
const serverCli = 'node_modules/.bin/joinbud-native-server';

function rejectedCommand(args, reason) {
  const run = spawnSync('node', [serverCli, ...args], { encoding: 'utf8', timeout: 8_000 });
  if (run.error) throw run.error;
  assert.equal(
    run.status,
    1,
    `${run.stdout}
${run.stderr}`,
  );
  assert.match(run.stderr, reason);
  assert.doesNotMatch(run.stdout, /JOINBUD_NATIVE_SERVER_LISTEN=/);
}

const server = spawn('node', [serverCli, 'run', '--listen', '127.0.0.1:0'], {
  detached: true,
  env: { ...process.env, JOINBUD_FIXTURE_REPORT_SECRET: secret },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout });
const exited = once(server, 'close');
const watchdog = setTimeout(() => {
  try {
    if (server.pid) process.kill(-server.pid, 'SIGKILL');
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}, 25_000);

function failure(result, code) {
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(result.error.code, code, JSON.stringify(result));
  assert(!JSON.stringify(result).includes(secret));
}

try {
  let host;
  for await (const line of lines) {
    host = /^JOINBUD_NATIVE_SERVER_LISTEN=(127\.0\.0\.1:\d+)$/.exec(line)?.[1];
    if (host) break;
  }
  assert(host, 'Headless Axum process did not announce its bound address');
  const base = `http://${host}`;
  const client = createClient(apiRoutes, createHttpTransport(base));
  const reader = { authorization: fixtureReader };
  const auditor = { authorization: fixtureAuditor };

  function report(id) {
    return client.report({ id }, auditor);
  }

  async function untilReport(id, predicate) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const result = await report(id);
      assert.equal(result.ok, true, JSON.stringify(result));
      if (predicate(result.value)) return result.value;
      await wait(20);
    }
    assert.fail(`Timed out observing the scope lifecycle for ${id}`);
  }

  const initial = await client.order({ id: 'JB-00042' }, reader);
  assert.deepEqual(initial, {
    ok: true,
    value: { id: 'JB-00042', customer: 'Aurora Supply', totalCents: 4_500, scopeUses: 1 },
  });
  const parallel = await Promise.all([
    client.order({ id: 'JB-00042', waitMs: 20 }, reader),
    client.order({ id: 'JB-00043', waitMs: 10 }, reader),
    client.order({ id: 'JB-00044' }, reader),
  ]);
  for (const result of parallel) {
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.value.scopeUses, 1, 'Parallel requests must start with a fresh scope');
  }
  const { value: settled } = await report('JB-00042');
  assert.deepEqual(settled, { volume: '135.00', started: 2, disposed: 2, cancelled: 0 });
  failure(await client.order({ id: 'JB-00042' }), 'UNAUTHORIZED');
  failure(await client.order({ id: 'JB-00042' }, auditor), 'FORBIDDEN');
  failure(await client.order({ id: 'incorrect' }, reader), 'INVALID_INPUT');
  failure(await client.order({ id: 'JB-99999' }, reader), 'NOT_FOUND');
  failure(await client.localNote({ id: 'JB-00042' }), 'NOT_FOUND');
  failure(await client.report({ id: 'JB-00042' }, reader), 'FORBIDDEN');

  const request = (route, input, authorization, headers = {}) =>
    fetch(`${base}/api/${route}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(authorization && { authorization }),
        ...headers,
      },
      body: input,
      signal: AbortSignal.timeout(4_000),
    });
  const statusCases = [
    ['orders.get', '{"id":"JB-00042"}', undefined, 401, 'UNAUTHORIZED'],
    ['orders.get', '{"id":"JB-00042"}', fixtureAuditor, 403, 'FORBIDDEN'],
    ['orders.get', '{"id":"incorrect"}', fixtureReader, 400, 'INVALID_INPUT'],
    ['orders.get', '{ malformed JSON', fixtureReader, 400, 'INVALID_INPUT'],
    ['orders.get', '{"id":"JB-99999"}', fixtureReader, 404, 'NOT_FOUND'],
    ['absent.route', '{}', undefined, 404, 'NOT_FOUND'],
  ];
  for (const [route, input, authorization, status, code] of statusCases) {
    const response = await request(route, input, authorization);
    assert.equal(response.status, status, route);
    failure(await response.json(), code);
  }

  const largeRequest = await request(
    'orders.get',
    JSON.stringify({ id: 'JB-00042', note: 'a'.repeat(65_536) }),
    fixtureReader,
  );
  assert.equal(largeRequest.status, 413);
  failure(await largeRequest.json(), 'INVALID_INPUT');
  const invalidDeadline = await request('orders.get', '{"id":"JB-00042"}', fixtureReader, {
    'x-joinbud-timeout-ms': '0',
  });
  assert.equal(invalidDeadline.status, 400);
  failure(await invalidDeadline.json(), 'INVALID_INPUT');

  const { value: beforeCancel } = await report('JB-00043');
  const controller = new AbortController();
  const cancelledOrder = client.order(
    { id: 'JB-00043', waitMs: 15_000 },
    { ...reader, signal: controller.signal },
  );
  await untilReport('JB-00043', (value) => value.started > beforeCancel.started);
  controller.abort();
  failure(await cancelledOrder, 'CANCELLED');
  const afterCancel = await untilReport(
    'JB-00043',
    (value) => value.disposed > beforeCancel.disposed && value.cancelled > beforeCancel.cancelled,
  );
  assert.equal(afterCancel.started, beforeCancel.started + 1);
  assert.equal(afterCancel.disposed, beforeCancel.disposed + 1);
  assert.equal(afterCancel.cancelled, beforeCancel.cancelled + 1);

  const { value: beforeDeadline } = await report('JB-00044');
  const deadlineResponse = await request(
    'orders.get',
    '{"id":"JB-00044","waitMs":15000}',
    fixtureReader,
    { 'x-joinbud-timeout-ms': '150' },
  );
  assert.equal(deadlineResponse.status, 504);
  failure(await deadlineResponse.json(), 'DEADLINE_EXCEEDED');
  await untilReport(
    'JB-00044',
    (value) =>
      value.disposed > beforeDeadline.disposed && value.cancelled > beforeDeadline.cancelled,
  );

  const { value: beforeRebuild } = await report('JB-00042');
  const pinnedCall = client.order({ id: 'JB-00042', waitMs: 4_000 }, reader);
  await untilReport('JB-00042', (value) => value.started === beforeRebuild.started + 1);
  const invalidSource = join(resultDirectory, 'invalid-fixture-entry.ts');
  await writeFile(invalidSource, 'export default', { flag: 'wx' });
  try {
    rejectedCommand(['build', invalidSource], /Unexpected end of file|Expected expression/);
    assert.equal(await readFile(pointer, 'utf8'), current);
    const { value: duringRebuild } = await report('JB-00042');
    assert.equal(duringRebuild.disposed, beforeRebuild.disposed, 'Request must still be in flight');
    assert.deepEqual(await pinnedCall, initial);
  } finally {
    await rm(invalidSource);
  }

  assert.deepEqual(await client.order({ id: 'JB-00042' }, reader), initial);
  console.log(
    `Headless Axum passed typed handler parity, validation, authorization, status mapping, cancellation, deadlines, generation pinning, scope disposal and dependency isolation on ${process.platform}/${process.arch}.`,
  );
} finally {
  lines.close();
  server.kill('SIGTERM');
  await exited;
  clearTimeout(watchdog);
}
const [code, signal] = await exited;
assert.equal(code, 0, `The headless server did not shut down cleanly (${signal ?? code})`);

try {
  await appendFile(workerPath, '\n// Stage 3 cache integrity fixture\n');
  rejectedCommand(['run', '--listen', '127.0.0.1:0'], /Native server build integrity check failed/);
} finally {
  await writeFile(workerPath, worker);
}
console.log('Tampered worker cache was rejected before opening an HTTP listener.');
