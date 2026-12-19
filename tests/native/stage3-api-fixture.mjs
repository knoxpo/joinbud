import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

function command(cwd, bun, env, script, expectedStatus = 0) {
  const result = spawnSync(bun, ['run', script], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 300_000,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, expectedStatus, `${script}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

function flatten(node) {
  return [node, ...node.children.flatMap(flatten)];
}

function label(node) {
  return (node.text ?? '') + node.children.map(label).join('');
}

async function desktopWorker(cwd, env) {
  const output = join(cwd, '.joinbud', 'native');
  const { generation } = JSON.parse(await readFile(join(output, 'current.json'), 'utf8'));
  const build = join(output, generation);
  const manifest = JSON.parse(await readFile(join(build, 'manifest.json'), 'utf8'));
  assert.equal(manifest.profile, 'compatibility');
  assert.equal(manifest.renderer.name, 'gpui');
  assert.equal(manifest.runtime.name, 'node');
  const workerPath = join(build, manifest.javascript.worker);
  const workerText = await readFile(workerPath, 'utf8');
  const graph = JSON.stringify(manifest.javascript);
  assert.match(graph, /@joinbud\/native-api/);
  for (const forbidden of [
    'reports.server',
    'JOINBUD_FIXTURE_REPORT_SECRET',
    'STAGE3_SERVER_ONLY_REPORT_IMPLEMENTATION',
    'stage3-fixture-runtime-secret',
    'decimal.js',
    '@joinbud/native-server',
    '@joinbud/native-joinbud',
    '@joinbud/di',
    '@joinbud/router',
    '@joinbud/forms',
    '@joinbud/signals',
  ]) {
    assert(
      !graph.includes(forbidden) && !workerText.includes(forbidden),
      `Desktop artifact contains ${forbidden}`,
    );
  }

  const noListen = `data:text/javascript,${encodeURIComponent(
    `import { Server } from 'node:net';
     Server.prototype.listen = function () { throw new Error('The local fixture must not start a TCP server'); };`,
  )}`;
  const child = spawn('node', ['--import', noListen, workerPath, ''], {
    cwd,
    env,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const exited = once(child, 'close');
  const lines = createInterface({ input: child.stdout });
  const commits = lines[Symbol.asyncIterator]();
  const watchdog = setTimeout(() => child.kill(), 12_000);
  let revision = 0;

  async function matchCommit(text) {
    for (;;) {
      const next = await commits.next();
      assert.equal(next.done, false, `Desktop worker exited before rendering ${text}`);
      const frame = JSON.parse(next.value);
      assert.equal(frame.protocol, 1);
      assert.equal(frame.kind, 'commit', frame.message);
      assert(frame.revision > revision, 'Desktop worker revision did not increase');
      revision = frame.revision;
      if (frame.children.some((node) => label(node).includes(text))) return frame;
    }
  }

  function click(frame, name) {
    const target = frame.children
      .flatMap(flatten)
      .find((node) => node.clickable && label(node) === name);
    assert(target, `Missing GPUI action ${name}`);
    child.stdin.write(
      `${JSON.stringify({
        protocol: 1,
        kind: 'click',
        id: target.id,
        revision: frame.revision,
      })}\n`,
    );
  }

  try {
    let frame = await matchCommit('Order JB-00042 · Aurora Supply · $45.00 · Scope uses 1');
    for (const [button, result] of [
      ['Load another order', 'Order JB-00043 · Riverbend Goods · $27.50 · Scope uses 1'],
      ['Lookup without credentials', 'Error UNAUTHORIZED'],
      ['Lookup without permission', 'Error FORBIDDEN'],
      ['Validate order ID', 'Error INVALID_INPUT'],
      ['Lookup missing order', 'Error NOT_FOUND'],
      ['Cancel lookup', 'Error CANCELLED'],
      ['Local note', 'Saved locally for JB-00042'],
    ]) {
      click(frame, button);
      frame = await matchCommit(result);
    }
  } finally {
    child.stdin.end();
    lines.close();
    await exited;
    clearTimeout(watchdog);
  }
  assert.equal(child.exitCode, 0, 'Typed orders worker failed to exit cleanly');
  console.log(
    'Packed GPUI worker passed local typed requests, validation, authorization, cancellation and server-code exclusion without starting a listener.',
  );
}

/** Run this in a fresh desktop or headless consumer installed from the Stage 3 archives. */
export async function verifyStage3ApiFixture({ cwd, bun, env, mode }) {
  if (mode === 'server') {
    command(cwd, bun, env, 'typecheck:server');
    command(cwd, bun, env, 'build:server');
    console.log(command(cwd, bun, env, 'test:server').trim());
    return;
  }
  assert.equal(mode, 'desktop');
  command(cwd, bun, env, 'typecheck');
  command(cwd, bun, env, 'analyze');
  const diagnostics = JSON.parse(command(cwd, bun, env, 'analyze:server-leak', 1));
  const serverOnly = diagnostics.find(({ code }) => code === 'NATIVE_COMPAT_SERVER_ONLY');
  assert(serverOnly, JSON.stringify(diagnostics));
  assert.match(JSON.stringify(serverOnly), /ServerLeak\.tsx.*reports\.server\.ts/);
  command(cwd, bun, env, 'build');
  await desktopWorker(cwd, env);
}
