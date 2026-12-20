import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  computePackages,
  installFixture,
  packedNativeEnv,
  packNativeTarballs,
} from './native-stage2.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'dist', 'native', 'stage3');
const desktop = [
  'native',
  'native-react',
  'native-types',
  'native-compat',
  'native-api',
  ...computePackages,
];
const server = ['native-api', 'native-server'];
const ecosystem = [...desktop, 'native-server', 'native-vite', 'native-joinbud'];
const fixture = 'typed-orders';
const bun = process.execPath;

async function readVerifiedTarballs(directory) {
  const sums = await readFile(join(directory, 'SHA256SUMS'), 'utf8');
  const tarballs = new Map();
  for (const line of sums.trim().split(/\r?\n/)) {
    const match = line.match(
      /^([0-9a-f]{64}) {2}(joinbud-([a-z]+(?:-[a-z]+)*)-\d+\.\d+\.\d+\.tgz)$/,
    );
    assert(match, `Invalid SHA256SUMS entry ${line}`);
    const [, expected, filename, name] = match;
    assert(!tarballs.has(name), `Duplicate package ${name} in SHA256SUMS`);
    const path = join(directory, filename);
    const actual = createHash('sha256')
      .update(await readFile(path))
      .digest('hex');
    assert.equal(actual, expected, `Checksum mismatch for ${filename}`);
    tarballs.set(name, path);
  }
  assert.deepEqual([...tarballs.keys()].sort(), [...ecosystem].sort());
  return tarballs;
}

export async function withStage3Fixture({ artifacts = output, mode }, check) {
  assert(mode === 'desktop' || mode === 'server', 'Choose the desktop or server fixture');
  const verified = await readVerifiedTarballs(artifacts);
  const nativePackages = mode === 'desktop' ? desktop : server;
  const tarballs = new Map(nativePackages.map((name) => [`@joinbud/${name}`, verified.get(name)]));
  const env = {
    ...packedNativeEnv(),
    JOINBUD_NATIVE_CARGO_TARGET_DIR:
      process.env.JOINBUD_NATIVE_CARGO_TARGET_DIR ??
      join(root, 'packages', 'native', 'host', 'target'),
    JOINBUD_NATIVE_SERVER_CARGO_TARGET_DIR:
      process.env.JOINBUD_NATIVE_SERVER_CARGO_TARGET_DIR ??
      join(root, 'packages', 'native-server', 'host', 'target'),
  };
  const scratch = await mkdtemp(join(tmpdir(), `joinbud-native-stage3-${mode}-`));
  try {
    const cwd = await installFixture(scratch, fixture, tarballs, (manifest) => {
      for (const packageName of ecosystem) {
        if (!nativePackages.includes(packageName)) {
          delete manifest.dependencies[`@joinbud/${packageName}`];
        }
      }
      if (mode === 'desktop') {
        delete manifest.dependencies['decimal.js'];
      } else {
        delete manifest.dependencies.react;
        delete manifest.devDependencies['@types/react'];
      }
    });
    await check({ cwd, bun, env, mode });
  } catch (error) {
    console.error(`Stage 3 ${mode} consumer retained at ${scratch}`);
    throw error;
  }
  await rm(scratch, { recursive: true, force: true });
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      artifacts: { type: 'string' },
      destination: { type: 'string' },
      verify: { type: 'string' },
    },
  });
  assert(
    values.artifacts === undefined || values.destination === undefined,
    'Choose --artifacts to verify existing tarballs or --destination to pack new tarballs',
  );
  const artifacts = resolve(values.artifacts || values.destination || output);
  const mode = values.verify;
  assert(!mode || ['all', 'desktop', 'server'].includes(mode), 'Use --verify=all|desktop|server');
  if (!values.artifacts) {
    await packNativeTarballs(ecosystem, artifacts);
    console.log(`Stage 3 tarballs and SHA256SUMS: ${artifacts}`);
  }
  if (mode) {
    const { verifyStage3ApiFixture } = await import('../tests/native/stage3-api-fixture.mjs');
    if (mode === 'desktop' || mode === 'all') {
      assert(
        [
          'darwin/arm64',
          'darwin/x64',
          'linux/x64',
          'linux/arm64',
          'win32/x64',
          'win32/arm64',
        ].includes(`${process.platform}/${process.arch}`),
        'Stage 3 desktop builds target macOS x64/arm64, Linux x64/arm64 (X11), and Windows x64/arm64',
      );
      await withStage3Fixture({ artifacts, mode: 'desktop' }, verifyStage3ApiFixture);
    }
    if (mode === 'server' || mode === 'all') {
      console.log(`Verifying the headless transport on ${process.platform}/${process.arch}`);
      await withStage3Fixture({ artifacts, mode: 'server' }, verifyStage3ApiFixture);
    }
  }
}
