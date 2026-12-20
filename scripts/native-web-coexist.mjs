import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, lstat, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computePackages } from './native-stage2.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const artifacts = resolve(process.argv[2] ?? join(root, 'dist', 'native', 'stage2'));
const fixture = join(root, 'tests', 'fixtures', 'native', 'web-coexist');
const consumer = await mkdtemp(join(tmpdir(), 'joinbud-native-web-coexist-'));
const bun = process.execPath;
const env = {
  ...process.env,
  PATH: `${dirname(bun)}:${process.env.PATH}`,
  BUN_INSTALL_CACHE_DIR: process.env.BUN_INSTALL_CACHE_DIR ?? join(root, '.cache', 'bun'),
};
const tarballs = new Map(
  await Promise.all(
    // @joinbud/native depends on the compute packages, which must come from the same release.
    ['native', 'native-react', 'native-types', 'native-compat', ...computePackages].map(
      async (name) => {
        const { version } = JSON.parse(
          await readFile(join(root, 'packages', name, 'package.json'), 'utf8'),
        );
        return [`@joinbud/${name}`, join(artifacts, `joinbud-${name}-${version}.tgz`)];
      },
    ),
  ),
);

function command(executable, args) {
  const result = spawnSync(executable, args, {
    cwd: consumer,
    env,
    encoding: 'utf8',
    timeout: 180_000,
  });
  if (result.error) throw result.error;
  assert.equal(
    result.status,
    0,
    `${executable} ${args.join(' ')}\n${result.stdout}\n${result.stderr}`,
  );
  return result.stdout;
}

function install() {
  command(bun, ['install', '--ignore-scripts', '--linker', 'hoisted', '--prefer-offline']);
}

async function hashes(directory) {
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

try {
  for (const path of tarballs.values()) assert((await lstat(path)).isFile(), path);
  const generated = new Set(['bun.lock', 'dist', 'node_modules']);
  await cp(fixture, consumer, {
    recursive: true,
    filter: (source) => !generated.has(basename(source)),
  });
  install();
  command(bun, ['run', 'build']);
  const output = join(consumer, 'dist');
  const before = await hashes(output);
  assert(before.has('index.html'));
  assert([...before.keys()].some((name) => name.endsWith('.js')));
  assert([...before.keys()].some((name) => name.endsWith('.css')));

  const manifestPath = join(consumer, 'package.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const local = Object.fromEntries([...tarballs].map(([name, path]) => [name, `file:${path}`]));
  Object.assign(manifest.devDependencies, local);
  manifest.overrides = local;
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  install();
  const lock = Bun.JSONC.parse(await readFile(join(consumer, 'bun.lock'), 'utf8'));
  for (const [name, path] of tarballs) {
    const target = join(consumer, 'node_modules', name);
    const installed = JSON.parse(await readFile(join(target, 'package.json'), 'utf8'));
    assert.equal(installed.name, name);
    assert.equal(`joinbud-${name.split('/').at(-1)}-${installed.version}.tgz`, basename(path));
    const locked = lock.packages[name];
    assert(locked[0].endsWith(basename(path)), name);
    assert.equal(
      locked.at(-1),
      `sha512-${createHash('sha512')
        .update(await readFile(path))
        .digest('base64')}`,
    );
    assert.equal((await lstat(target)).isSymbolicLink(), false);
  }

  const diagnostics = command(bun, [
    'run',
    '--silent',
    'joinbud-native',
    'analyze',
    'src/native.jsx',
    '--json',
  ]);
  assert.deepEqual(JSON.parse(diagnostics), []);
  assert.deepEqual(await hashes(output), before, 'Native analysis changed the existing web output');
  command(bun, ['run', 'build']);
  assert.deepEqual(
    await hashes(output),
    before,
    'Web output changed after installing native tooling',
  );
  assert.deepEqual(await hashes(join(consumer, 'src')), await hashes(join(fixture, 'src')));
  assert.equal(
    await readFile(join(consumer, 'index.html'), 'utf8'),
    await readFile(join(fixture, 'index.html'), 'utf8'),
  );
  console.log(
    `Vite web build is byte-identical across ${before.size} files after native installation and analysis.`,
  );
} catch (error) {
  console.error(`External web fixture retained at ${consumer}`);
  throw error;
}

await rm(consumer, { recursive: true, force: true });
