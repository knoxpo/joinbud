import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { createInterface } from 'node:readline';

async function outputHashes(directory) {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return new Map(
    await Promise.all(
      entries
        .filter((entry) => entry.isFile())
        .map(async (entry) => {
          const path = join(entry.parentPath, entry.name);
          return [
            relative(directory, path),
            createHash('sha256')
              .update(await readFile(path))
              .digest('hex'),
          ];
        }),
    ),
  );
}

function text(node) {
  return (node.text ?? '') + node.children.map(text).join('');
}

async function checkDesktopWorker(directory, worker, env) {
  const child = spawn('node', [join(directory, worker), ''], {
    cwd: directory,
    env,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const exited = once(child, 'close');
  const output = createInterface({ input: child.stdout });
  const lines = output[Symbol.asyncIterator]();
  const deadline = setTimeout(() => child.kill(), 10_000);

  async function commit() {
    const line = await lines.next();
    assert(!line.done, 'The Vite desktop worker exited before rendering');
    const message = JSON.parse(line.value);
    assert.equal(message.kind, 'commit', message.message);
    assert.equal(message.protocol, 1);
    return message;
  }

  try {
    const before = await commit();
    assert.match(before.children.map(text).join(' '), /Shared Vite counter.*Count 0/);
    const button = before.children[0].children.find(
      (node) => node.clickable && text(node) === 'Increment',
    );
    assert(button, 'The shared counter did not expose a native button');
    child.stdin.write(
      `${JSON.stringify({ protocol: 1, kind: 'click', id: button.id, revision: before.revision })}\n`,
    );
    assert.match((await commit()).children.map(text).join(' '), /Count 1/);
  } finally {
    child.stdin.end();
    output.close();
    await exited;
    clearTimeout(deadline);
  }
}

/** Exercise the opt-in adapter in a fresh Vite consumer with the staged tarballs installed. */
export async function verifyViteAdapter(cwd, bun, env = process.env) {
  function command(script, expected = 0, extra = []) {
    const result = spawnSync(bun, ['run', '--silent', script, ...extra], {
      cwd,
      env,
      encoding: 'utf8',
      timeout: 180_000,
    });
    if (result.error) throw result.error;
    assert.equal(result.status, expected, `${script}\n${result.stdout}\n${result.stderr}`);
    return result;
  }

  command('build:web-baseline');
  const root = join(cwd, 'app');
  const webOutput = join(root, 'dist');
  const baseline = await outputHashes(webOutput);
  assert(baseline.has('index.html'));
  assert([...baseline.keys()].some((name) => name.endsWith('.js')));
  assert([...baseline.keys()].some((name) => name.endsWith('.css')));

  command('build');
  assert.deepEqual(await outputHashes(webOutput), baseline, 'The adapter changed the web bundle');

  const absent = command('joinbud-native-vite', 1, ['analyze', '--config', 'vite.web.config.ts']);
  assert.match(absent.stderr, /Add one nativeDesktop/);
  assert.deepEqual(JSON.parse(command('native:analyze').stdout), []);

  for (const [script, reached] of [
    ['native:reject', 'report.server.ts'],
    ['native:reject-marker', 'server-only'],
  ]) {
    const diagnostics = JSON.parse(command(script, 1).stdout);
    const failure = diagnostics.find(({ code }) => code === 'NATIVE_COMPAT_SERVER_ONLY');
    assert(failure, JSON.stringify(diagnostics));
    assert(failure.line >= 1 && failure.column >= 1);
    assert(failure.message.includes('Import chain:'), failure.message);
    assert(failure.message.includes(reached), failure.message);
    if (script === 'native:reject') {
      assert.match(failure.message, /rejected\.tsx.*report\.ts.*report\.server\.ts/);
    }
  }

  if (process.platform === 'darwin' && process.arch === 'arm64') {
    command('native:build');
    const output = join(root, '.joinbud', 'native');
    const { generation } = JSON.parse(await readFile(join(output, 'current.json'), 'utf8'));
    const directory = join(output, generation);
    const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
    assert.equal(manifest.entry, 'src/native.tsx');
    assert.equal(manifest.renderer.name, 'gpui');
    assert(!manifest.javascript.entries.some((path) => path.includes('.server.')));
    assert(
      !(await readFile(join(directory, manifest.javascript.worker), 'utf8')).includes(
        'internal report runtime fixture',
      ),
    );
    await checkDesktopWorker(directory, manifest.javascript.worker, env);
  }

  assert.deepEqual(await outputHashes(webOutput), baseline, 'Native work changed the web output');
  console.log(
    'Vite adapter preserved its web output, excluded server imports, and resolved the explicit desktop entry.',
  );
}
