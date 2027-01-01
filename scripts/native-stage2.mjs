import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, cp, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { checkJoinBudAdapter } from '../tests/native/check-joinbud-adapter.mjs';
import { verifyViteAdapter } from '../tests/native/vite-adapter.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = join(root, 'dist', 'native', 'stage2');
const fixtures = join(root, 'tests', 'fixtures', 'native');
const bun = process.execPath;
/** What @joinbud/native installs besides the native packages: Rust compute crate support (resource needs decorators). */
export const computePackages = ['compiler', 'compute', 'resource', 'decorators', 'delta'];
const core = ['native', 'native-react', 'native-types', 'native-compat', ...computePackages];
const packages = [...core, 'native-vite', 'native-joinbud'];
const sdk = ['delta', 'di', 'router', 'react', 'forms'];
const licenses = ['LICENSE-MIT', 'LICENSE-APACHE'];

export function packedNativeEnv() {
  const pathKey =
    process.platform === 'win32'
      ? (Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH')
      : 'PATH';
  return {
    ...process.env,
    [pathKey]: [dirname(bun), process.env[pathKey]].filter(Boolean).join(delimiter),
    // Reads the fixtures' compute crates; built by linkComputeCrate.
    JOINBUD_COMPILER:
      process.env.JOINBUD_COMPILER ??
      join(
        root,
        'target',
        'debug',
        `joinbud-compiler${process.platform === 'win32' ? '.exe' : ''}`,
      ),
  };
}

const env = {
  ...packedNativeEnv(),
  BUN_INSTALL_CACHE_DIR: process.env.BUN_INSTALL_CACHE_DIR ?? join(root, '.cache', 'bun'),
  JOINBUD_NATIVE_CARGO_TARGET_DIR:
    process.env.JOINBUD_NATIVE_CARGO_TARGET_DIR ??
    join(root, 'packages', 'native', 'host', 'target'),
};

function command(cwd, program, args) {
  const result = spawnSync(program, args, { cwd, env, encoding: 'utf8', timeout: 600_000 });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${program} ${args[0]}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

async function json(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

function exportTargets(entry) {
  if (typeof entry === 'string') return [entry];
  return Object.values(entry ?? {}).flatMap(exportTargets);
}

export async function packNativeTarballs(packageNames = packages, destination = out) {
  command(root, bun, ['run', 'build:native']);
  const scratch = await mkdtemp(join(tmpdir(), 'joinbud-native-pack-'));
  const tarballs = new Map();
  const sums = [];
  try {
    for (const name of packageNames) {
      const directory = join(root, 'packages', name);
      const staged = join(scratch, name);
      const manifest = await json(join(directory, 'package.json'));
      const filename = `joinbud-${name}-${manifest.version}.tgz`;
      const entries = new Set(['package.json']);
      for (const pattern of manifest.files) {
        for (const file of new Bun.Glob(pattern).scanSync({ cwd: directory, onlyFiles: false })) {
          if (!licenses.includes(file)) entries.add(file);
        }
      }
      for (const entry of entries) {
        const target = join(staged, entry);
        await mkdir(dirname(target), { recursive: true });
        await cp(join(directory, entry), target, { recursive: true });
      }
      for (const license of licenses) await cp(join(root, license), join(staged, license));
      // The staged copy is outside the workspace, so resolve workspace: ranges as bun pm pack
      // would inside it.
      const stagedManifest = await json(join(staged, 'package.json'));
      for (const section of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
        for (const [dependency, range] of Object.entries(stagedManifest[section] ?? {})) {
          if (!range.startsWith('workspace:')) continue;
          const { version } = await json(
            join(root, 'packages', dependency.replace('@joinbud/', ''), 'package.json'),
          );
          const kind = range.slice('workspace:'.length);
          stagedManifest[section][dependency] = kind === '*' ? version : `${kind}${version}`;
        }
      }
      await writeFile(join(staged, 'package.json'), `${JSON.stringify(stagedManifest, null, 2)}\n`);
      const binaries =
        typeof manifest.bin === 'string' ? [manifest.bin] : Object.values(manifest.bin ?? {});
      for (const binary of binaries) await chmod(join(staged, binary), 0o755);
      command(staged, bun, ['pm', 'pack', '--ignore-scripts', '--quiet', '--destination', scratch]);

      const tarball = join(scratch, filename);
      const packed = JSON.parse(command(staged, 'tar', ['-xOzf', tarball, 'package/package.json']));
      assert.equal(packed.name, manifest.name);
      assert.equal(packed.version, manifest.version);
      const contents = new Set(command(staged, 'tar', ['-tzf', tarball]).trim().split(/\r?\n/));
      for (const target of [
        ...exportTargets(packed.exports),
        ...binaries,
        ...exportTargets(packed.types),
      ]) {
        assert(
          contents.has(`package/${target.replace(/^\.\//, '')}`),
          `${packed.name} is missing ${target}`,
        );
      }
      for (const section of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
        for (const [dependency, version] of Object.entries(packed[section] ?? {})) {
          assert(
            !/^(workspace|file|link):/.test(version),
            `${packed.name} ${dependency}: ${version}`,
          );
        }
      }
      for (const license of licenses) {
        const text = command(staged, 'tar', ['-xOzf', tarball, `package/${license}`]);
        assert.equal(text, await readFile(join(root, license), 'utf8'));
      }
      const hash = createHash('sha256')
        .update(await readFile(tarball))
        .digest('hex');
      sums.push(`${hash}  ${filename}`);
      tarballs.set(manifest.name, join(destination, filename));
    }

    await mkdir(destination, { recursive: true });
    for (const file of tarballs.values()) await cp(join(scratch, basename(file)), file);
    await writeFile(join(destination, 'SHA256SUMS'), `${sums.sort().join('\n')}\n`);
    return tarballs;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function packFrameworkSdk(scratch) {
  const tarballs = new Map();
  for (const name of sdk) {
    const directory = join(root, 'packages', name);
    const manifest = await json(join(directory, 'package.json'));
    command(directory, bun, [
      'pm',
      'pack',
      '--ignore-scripts',
      '--quiet',
      '--destination',
      scratch,
    ]);
    const file = join(scratch, `joinbud-${name}-${manifest.version}.tgz`);
    const packed = JSON.parse(command(directory, 'tar', ['-xOzf', file, 'package/package.json']));
    assert.equal(packed.version, manifest.version);
    for (const section of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
      for (const version of Object.values(packed[section] ?? {})) {
        assert(!/^(workspace|file|link):/.test(version), `${packed.name} retains ${version}`);
      }
    }
    tarballs.set(packed.name, file);
  }
  return tarballs;
}

function selectTarballs(tarballs, names) {
  return new Map(names.map((name) => [`@joinbud/${name}`, tarballs.get(`@joinbud/${name}`)]));
}

async function readTarballs(names) {
  return new Map(
    await Promise.all(
      names.map(async (name) => {
        const { version } = await json(join(root, 'packages', name, 'package.json'));
        return [`@joinbud/${name}`, join(out, `joinbud-${name}-${version}.tgz`)];
      }),
    ),
  );
}

export async function installFixture(scratch, name, tarballs, configureManifest) {
  const cwd = join(scratch, name);
  const generated = new Set(['.joinbud', 'bun.lock', 'dist', 'node_modules']);
  await cp(join(fixtures, name), cwd, {
    recursive: true,
    filter: (source) => !generated.has(basename(source)),
  });
  const pkgPath = join(cwd, 'package.json');
  const pkg = await json(pkgPath);
  configureManifest?.(pkg);
  const local = Object.fromEntries(
    [...tarballs].map(([name, file]) => [name, `file:${file.split(sep).join('/')}`]),
  );
  Object.assign(pkg.dependencies, local);
  pkg.overrides = local;
  await writeFile(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
  command(cwd, bun, ['install', '--ignore-scripts', '--linker', 'hoisted', '--prefer-offline']);

  const lock = Bun.JSONC.parse(await readFile(join(cwd, 'bun.lock'), 'utf8'));
  for (const [name, file] of tarballs) {
    const target = join('node_modules', name);
    const installed = await json(join(cwd, target, 'package.json'));
    assert.equal(installed.name, name);
    assert.equal(`joinbud-${name.split('/').at(-1)}-${installed.version}.tgz`, basename(file));
    const locked = lock.packages[name];
    assert(locked[0].endsWith(basename(file)), name);
    assert.equal(
      locked.at(-1),
      `sha512-${createHash('sha512')
        .update(await readFile(file))
        .digest('base64')}`,
    );
    assert.equal((await lstat(join(cwd, target))).isSymbolicLink(), false);
  }
  const joinbud = new Set(
    Object.values(lock.packages).flatMap(
      ([specifier]) => specifier.match(/^(@joinbud\/[^@]+)@/)?.[1] ?? [],
    ),
  );
  // decorators' prebuilt binaries are optional dependencies that come from the registry.
  // Read from the lockfile: a headless consumer may not install decorators at all.
  const { optionalDependencies = {} } = lock.packages['@joinbud/decorators']?.[1] ?? {};
  for (const name of Object.keys(optionalDependencies)) joinbud.delete(name);
  assert.deepEqual([...joinbud].sort(), [...tarballs.keys()].sort());
  return cwd;
}

async function build(cwd, runtime = 'node') {
  command(cwd, bun, ['run', 'analyze']);
  command(cwd, bun, ['run', 'build']);
  const out = join(cwd, '.joinbud', 'native');
  const { generation } = await json(join(out, 'current.json'));
  const dir = join(out, generation);
  const manifest = await json(join(dir, 'manifest.json'));
  assert.equal(manifest.protocol, 2);
  assert.equal(manifest.renderer.name, 'gpui');
  assert.equal(manifest.runtime.name, runtime);
  const graph = await readFile(join(dir, manifest.rust.dependencyGraph), 'utf8');
  const nativeCrates = [
    ...new Set(
      Array.from(graph.matchAll(/(?:^|[├└]── )(joinbud-[\w-]+) v/gm), (match) => match[1]),
    ),
  ];
  assert.deepEqual(nativeCrates, ['joinbud-native-host']);
  assert(graph.includes('gpui v0.3.0'));
  return { dir, manifest };
}

function flatten(node) {
  return [node, ...node.children.flatMap(flatten)];
}

function label(node) {
  return (node.text ?? '') + node.children.map(label).join('');
}

async function checkWorker({ dir, manifest }, exercise) {
  const child = spawn(
    manifest.runtime.name,
    [
      join(dir, manifest.javascript.worker),
      manifest.rust.calculator ? join(dir, manifest.rust.calculator) : '',
    ],
    { env, stdio: ['pipe', 'pipe', 'inherit'] },
  );
  const input = createInterface({ input: child.stdout });
  const iterator = input[Symbol.asyncIterator]();
  const watchdog = setTimeout(() => child.kill(), 10_000);
  const exited = new Promise((resolve) => child.once('close', resolve));
  try {
    async function commit() {
      const next = await iterator.next();
      assert.equal(next.done, false, 'worker exited before commit');
      const message = JSON.parse(next.value);
      assert.equal(message.protocol, 2);
      assert.equal(message.kind, 'commit', message.message);
      return message;
    }
    function click(message, button) {
      const match = message.children
        .flatMap(flatten)
        .find((node) => node.clickable && label(node) === button);
      assert(match, button);
      child.stdin.write(
        `${JSON.stringify({
          kind: 'click',
          protocol: 2,
          id: match.id,
          revision: message.revision,
        })}\n`,
      );
    }
    await exercise({ commit, click });
  } finally {
    clearTimeout(watchdog);
    child.stdin.end();
    input.close();
    child.kill();
    await exited;
  }
}

/** Point the copied fixture's compute crate at this checkout's joinbud-compute crate, and build
 * the compiler that reads the crate. */
export async function linkComputeCrate(cwd) {
  command(root, 'cargo', ['build', '--locked', '-p', 'joinbud-compiler']);
  const manifest = join(cwd, 'crates', 'pricing', 'Cargo.toml');
  const text = await readFile(manifest, 'utf8');
  const sdk = join(root, 'compute', 'joinbud-compute').split(sep).join('/');
  const linked = text.replace(/path = "[^"]*joinbud-compute"/, `path = ${JSON.stringify(sdk)}`);
  assert.notEqual(linked, text);
  await writeFile(manifest, linked);
}

export async function verifyOrdersDeskWithTarballs(check, tarballs) {
  const scratch = await mkdtemp(join(tmpdir(), 'joinbud-native-orders-desk-'));
  try {
    const cwd = await installFixture(
      scratch,
      'orders-desk',
      tarballs ? selectTarballs(tarballs, core) : await readTarballs(core),
    );
    await linkComputeCrate(cwd);
    // The compute crate's declarations are generated by the build.
    await build(cwd);
    command(cwd, bun, ['run', 'typecheck']);
    await check({ cwd, bun, env });
  } catch (error) {
    console.error(`Orders desk fixture retained at ${scratch}`);
    throw error;
  }
  await rm(scratch, { recursive: true, force: true });
}

async function verify(tarballs) {
  assert.equal(
    `${process.platform}/${process.arch}`,
    'darwin/arm64',
    'Stage 2 qualifies macOS arm64',
  );
  const scratch = await mkdtemp(join(tmpdir(), 'joinbud-native-stage2-'));
  const coreTarballs = selectTarballs(tarballs, core);
  try {
    const orders = await installFixture(scratch, 'orders', coreTarballs);
    command(orders, bun, ['run', 'typecheck']);
    const hybrid = await build(orders);
    assert.equal(hybrid.manifest.profile, 'hybrid');
    assert(
      hybrid.manifest.javascript.packages.some(
        ({ name, version }) => name === 'decimal.js' && version === '10.6.0',
      ),
    );
    assert.equal(
      command(hybrid.dir, join(hybrid.dir, 'joinbud-calculation'), ['2', '1250']).trim(),
      '2500',
    );
    await checkWorker(hybrid, async ({ commit, click }) => {
      const first = await commit();
      assert.match(first.children.map(label).join(' '), /Subtotal \$12\.50/);
      click(first, 'Add item');
      assert.match((await commit()).children.map(label).join(' '), /Subtotal \$25\.00/);
    });
    const subtotal = join(orders, 'src', 'subtotal.ts');
    const original = await readFile(subtotal, 'utf8');
    const edited = original.replace(
      'quantity * unitPriceCents;',
      'quantity * unitPriceCents + 100;',
    );
    assert.notEqual(edited, original);
    await writeFile(subtotal, edited);
    const rebuilt = await build(orders);
    assert.notEqual(
      await readFile(join(hybrid.dir, 'generated.rs'), 'utf8'),
      await readFile(join(rebuilt.dir, 'generated.rs'), 'utf8'),
    );
    await checkWorker(rebuilt, async ({ commit, click }) => {
      const first = await commit();
      assert.match(first.children.map(label).join(' '), /Subtotal \$13\.50/);
      click(first, 'Add item');
      assert.match((await commit()).children.map(label).join(' '), /Subtotal \$26\.00/);
    });

    const jsx = await installFixture(scratch, 'jsx-list', coreTarballs);
    const compatibility = await build(jsx);
    assert.equal(compatibility.manifest.profile, 'compatibility');
    assert.equal(compatibility.manifest.rust.calculator, undefined);
    await checkWorker(compatibility, async ({ commit, click }) => {
      const first = await commit();
      click(first, 'Alpha clicks 0');
      const clicked = await commit();
      click(clicked, 'Reverse order');
      assert.match((await commit()).children.map(label).join(' '), /Beta clicks 0.*Alpha clicks 1/);
    });
    console.log(
      'Fresh TSX and JSX consumers passed the packed dependency, type, Rust and renderer checks.',
    );

    const compat = await installFixture(scratch, 'compat', coreTarballs);
    const probe = JSON.parse(command(compat, bun, ['run', 'probe']));
    assert.equal(probe.runtime, 'node');
    assert.equal(probe.platform, process.platform);
    assert.equal(probe.arch, process.arch);
    assert(probe.evidence.length > 0);
    const packedCompat = await build(compat);
    const report = packedCompat.manifest.javascript.compatibility;
    assert.equal(report.schemaVersion, 1);
    assert.equal(report.target.version, probe.version);
    const reports = [...report.packages, ...report.builtins];
    for (const { name, version, status, probe: probeName } of probe.evidence) {
      assert.equal(status, 'passed', name);
      const entry = reports.find((entry) => entry.name === name && entry.version === version);
      assert(entry, `${name}@${version} is missing from the packed compatibility report`);
      assert.equal(entry.status, 'supported', name);
      assert(entry.probes.includes(probeName), name);
    }
    await checkWorker(packedCompat, async ({ commit }) => {
      const started = (await commit()).children.map(label).join(' ');
      const expected = new RegExp(`Compatibility probes: ${probe.evidence.length} passed`);
      if (!expected.test(started)) {
        assert.match(started, /Running compatibility probes/);
        assert.match((await commit()).children.map(label).join(' '), expected);
      }
    });
    console.log(`Verified ${probe.evidence.length} dependency probes in the packed native worker.`);

    const bunRuntime = await installFixture(
      join(scratch, 'bun-runtime'),
      'compat/bun',
      coreTarballs,
    );
    const bunProbe = JSON.parse(command(bunRuntime, bun, ['run', 'probe']));
    assert.equal(bunProbe.runtime, 'bun');
    const packedBun = await build(bunRuntime, 'bun');
    assert.equal(packedBun.manifest.javascript.compatibility.target.runtime, 'bun');
    assert(packedBun.manifest.javascript.externalImports.includes('bun:sqlite'));
    await checkWorker(packedBun, async ({ commit }) => {
      let text = '';
      while (!/Bun probes: \d+ passed|failed/.test(text)) {
        text = (await commit()).children.map(label).join(' ');
      }
      assert.match(text, new RegExp(`Bun probes: ${bunProbe.evidence.length} passed`));
    });
    console.log('The packed Bun runtime worker ran bun:sqlite, Bun.file and Bun.serve.');

    const vite = await installFixture(
      scratch,
      'vite-adapter',
      selectTarballs(tarballs, [...core, 'native-vite']),
    );
    await verifyViteAdapter(vite, bun, env);

    const framework = await packFrameworkSdk(scratch);
    const joinbud = await installFixture(
      scratch,
      'joinbud-adapter',
      new Map([...selectTarballs(tarballs, [...core, 'native-joinbud']), ...framework]),
    );
    command(joinbud, bun, ['run', 'typecheck']);
    await checkWorker(await build(joinbud), checkJoinBudAdapter);
    console.log('The packed JoinBud adapter passed routing, forms, signals and DI checks.');

    const { verifyOrdersDeskWorker } = await import('../tests/native/orders-desk.mjs');
    await verifyOrdersDeskWithTarballs(verifyOrdersDeskWorker, tarballs);
  } catch (error) {
    console.error(`Consumer fixtures retained at ${scratch}`);
    throw error;
  }
  await rm(scratch, { recursive: true, force: true });
}

if (import.meta.main) {
  const tarballs = await packNativeTarballs();
  console.log(`Stage 2 tarballs and SHA256SUMS: ${out}`);
  if (process.argv.includes('--verify')) await verify(tarballs);
}
