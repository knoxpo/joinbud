import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const bun = process.execPath;
const target = resolve(root, process.env.CARGO_TARGET_DIR ?? 'target');
const fixtures = [];

function run(program, args, options = {}) {
  const result = spawnSync(program, args, { cwd: root, stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  assert.equal(
    result.status,
    0,
    `${program} ${args.join(' ')} exited with ${result.signal ?? result.status}`,
  );
}

async function pack(name, scratch) {
  const source = join(root, 'packages', name);
  const staged = join(scratch, name);
  await mkdir(staged);
  for (const file of ['package.json', 'dist', 'README.md']) {
    await cp(join(source, file), join(staged, file), { recursive: true });
  }
  for (const file of ['LICENSE-MIT', 'LICENSE-APACHE']) {
    await cp(join(root, file), join(staged, file));
  }
  const { version } = JSON.parse(await readFile(join(staged, 'package.json'), 'utf8'));
  run(bun, ['pm', 'pack', '--ignore-scripts', '--quiet', '--destination', scratch], {
    cwd: staged,
  });
  return join(scratch, `joinbud-${name}-${version}.tgz`);
}

async function startFixture(protocol) {
  const executable = join(target, 'debug', 'examples', 'tls_fixture');
  const child = spawn(executable, [protocol], { stdio: ['ignore', 'pipe', 'inherit'] });
  fixtures.push(child);
  const lines = createInterface({ input: child.stdout });
  try {
    const [line] = await Promise.race([
      once(lines, 'line', { signal: AbortSignal.timeout(5_000) }),
      once(child, 'exit').then(([code, signal]) => {
        throw new Error(
          `Flux ${protocol} fixture exited before reporting its origin (${signal ?? code})`,
        );
      }),
    ]);
    return { protocol, ...JSON.parse(line) };
  } finally {
    lines.close();
  }
}

assert.equal(process.platform, 'darwin', 'The Flux addon targets macOS arm64');
assert.equal(process.arch, 'arm64', 'Use native Apple Silicon Bun and Node.js');

run('cargo', ['test', '--locked', '-p', 'joinbud-flux', '--target-dir', target]);
run('cargo', [
  'test',
  '--locked',
  '-p',
  'joinbud-flux',
  '--features',
  'openssl',
  '--target-dir',
  target,
]);
run('cargo', [
  'build',
  '--locked',
  '-p',
  'joinbud-flux',
  '--example',
  'tls_fixture',
  '--target-dir',
  target,
]);
run(bun, ['run', 'build'], { cwd: join(root, 'packages', 'http') });
run(bun, ['run', 'build'], { cwd: join(root, 'packages', 'flux') });
run(bun, ['run', 'build:native'], { cwd: join(root, 'packages', 'flux') });

const scratch = await mkdtemp(join(tmpdir(), 'joinbud-flux-'));
try {
  const flux = await pack('flux', scratch);
  const http = await pack('http', scratch);
  const consumer = join(scratch, 'consumer');
  const cache = join(scratch, 'cache');
  const temp = join(scratch, 'temp');
  for (const directory of [consumer, cache, temp]) await mkdir(directory);
  await writeFile(
    join(consumer, 'package.json'),
    JSON.stringify({
      name: 'flux-packed-consumer',
      private: true,
      dependencies: {
        '@joinbud/flux': `file:../${basename(flux)}`,
        '@joinbud/http': `file:../${basename(http)}`,
      },
    }),
  );
  await cp(join(root, 'tests', 'flux', 'packed-consumer.mjs'), join(consumer, 'verify.mjs'));
  run(bun, ['install', '--ignore-scripts', '--offline'], {
    cwd: consumer,
    env: { ...process.env, BUN_INSTALL_CACHE_DIR: cache, TMPDIR: temp },
  });

  const config = [await startFixture('h1'), await startFixture('h2')];
  const opensslConfig = join(scratch, 'host-openssl.cnf');
  // The packaged addon should never inherit provider settings from the host.
  await writeFile(
    opensslConfig,
    'openssl_conf = openssl_init\n\n[openssl_init]\nalg_section = properties\n\n[properties]\ndefault_properties = provider=flux-test-unavailable\n',
  );
  const env = {
    ...process.env,
    JOINBUD_FLUX_FIXTURES: JSON.stringify(config),
    OPENSSL_CONF: opensslConfig,
  };
  for (const runtime of [bun, 'node']) {
    run(runtime, ['verify.mjs'], { cwd: consumer, env, timeout: 25_000 });
  }

  const out = join(root, 'dist', 'flux');
  await mkdir(out, { recursive: true });
  await cp(flux, join(out, basename(flux)));
  console.log(`Verified ${join(out, basename(flux))}`);
} finally {
  for (const fixture of fixtures) fixture.kill();
  await rm(scratch, { recursive: true, force: true });
}
