import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { verifyOrdersDeskWorker } from '../tests/native/orders-desk.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const packageName = 'joinbud-orders-desk';
const desktopId = 'dev.joinbud.native.ordersdesk';
const runtimeVersions = { node: '24.17.0', bun: '1.4.5' };
const standalone = [
  'native',
  'native-react',
  'native-types',
  'native-compat',
  'compiler',
  'compute',
  'resource',
  'signals',
];
const releasePackages = [
  ...standalone,
  'native-api',
  'native-server',
  'native-vite',
  'native-joinbud',
];

const { values } = parseArgs({
  options: {
    artifacts: { type: 'string' },
    'node-dist': { type: 'string' },
    'node-sha256': { type: 'string' },
    runtime: { type: 'string' },
    'bun-binary': { type: 'string' },
    'bun-sha256': { type: 'string' },
    'bun-license': { type: 'string' },
    destination: { type: 'string' },
    help: { type: 'boolean' },
  },
});

if (values.help) {
  console.log(
    'Usage: bun scripts/native-linux-installer.mjs --artifacts <Stage 3 archives> --destination <new output directory> (--node-dist <extracted official Node distribution> --node-sha256 <SHA-256 of extracted bin/node> | --runtime bun --bun-binary <official bun> --bun-sha256 <SHA-256 of bun> --bun-license <Bun LICENSE.md>)',
  );
  process.exit(0);
}

const architecture = {
  x64: { debian: 'amd64', elfMachine: 'Advanced Micro Devices X86-64' },
  arm64: { debian: 'arm64', elfMachine: 'AArch64' },
}[process.arch];
assert(process.platform === 'linux' && architecture, 'Build on Debian 12 amd64 or arm64');
const target = `linux-${process.arch}`;
const distributionName = `Debian 12 ${architecture.debian}`;
assert.equal(Bun.version, '1.4.5');
// The worker runtime the application chose in package.json, unless overridden.
const runtimeName =
  values.runtime ??
  JSON.parse(readFileSync(join(root, 'tests/fixtures/native/orders-desk/package.json'), 'utf8'))
    .joinbud?.runtime ??
  'node';
assert(runtimeName === 'node' || runtimeName === 'bun', 'Use --runtime node or --runtime bun');
const bunRuntime = runtimeName === 'bun';
const runtimeVersion = runtimeVersions[runtimeName];
assert(
  values.artifacts &&
    values.destination &&
    (bunRuntime ? values['bun-binary'] && values['bun-license'] : values['node-dist']),
  'Use --help for required arguments',
);
assert.match(
  values[bunRuntime ? 'bun-sha256' : 'node-sha256'] ?? '',
  /^[a-f0-9]{64}$/i,
  `Provide the verified ${bunRuntime ? 'Bun' : 'Node'} binary SHA-256`,
);

const archives = resolve(values.artifacts);
const destination = resolve(values.destination);
const sourceNode = bunRuntime
  ? resolve(values['bun-binary'])
  : join(resolve(values['node-dist']), 'bin', 'node');
const runtimeLicense = bunRuntime
  ? { from: resolve(values['bun-license']), to: 'Bun-LICENSE.md' }
  : { from: join(resolve(values['node-dist']), 'LICENSE'), to: 'Node.js-LICENSE.txt' };
const expectedNodeSha256 = values[bunRuntime ? 'bun-sha256' : 'node-sha256'].toLowerCase();

function query(program, args, options) {
  return execFileSync(program, args, { encoding: 'utf8', ...options }).trim();
}

async function json(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}

async function readRelease() {
  const sums = (await readFile(join(archives, 'SHA256SUMS'), 'utf8')).trim();
  const packages = new Map();
  for (const line of sums.split(/\r?\n/)) {
    const entry = /^([a-f0-9]{64}) {2}(joinbud-([a-z]+(?:-[a-z]+)*)-(\d+\.\d+\.\d+)\.tgz)$/.exec(
      line,
    );
    assert(entry, `Invalid SHA256SUMS entry: ${line}`);
    const [, digest, filename, name, version] = entry;
    assert(!packages.has(name), `Duplicate package in release: ${name}`);
    const path = join(archives, filename);
    assert.equal(await sha256(path), digest, `Archive does not match SHA256SUMS: ${filename}`);
    packages.set(name, { path, filename, version, sha256: digest });
  }
  assert.deepEqual([...packages.keys()].sort(), [...releasePackages].sort());
  return packages;
}

async function stageExecutable(from, to) {
  const headers = query('/usr/bin/readelf', ['--file-header', from], {
    env: { ...process.env, LC_ALL: 'C' },
  });
  assert.match(headers, /^[ \t]*Class:[ \t]+ELF64$/m, `${from} must use ELF64`);
  assert.match(headers, /^[ \t]*Data:[ \t]+.*little endian$/m, `${from} must be little-endian`);
  assert.equal(
    /^[ \t]*Machine:[ \t]+(.+)$/m.exec(headers)?.[1],
    architecture.elfMachine,
    `${from} must target ${target}`,
  );
  await copyFile(from, to);
  await chmod(to, 0o755);
}

async function copyNotices(cwd, licenses, manifest) {
  await Promise.all([
    copyFile(join(root, 'LICENSE-MIT'), join(licenses, 'LICENSE-MIT')),
    copyFile(join(root, 'LICENSE-APACHE'), join(licenses, 'LICENSE-APACHE')),
    copyFile(runtimeLicense.from, join(licenses, runtimeLicense.to)),
  ]);
  for (const { name, version } of manifest.javascript.packages) {
    if (name.startsWith('@joinbud/')) continue;
    assert.match(name, /^(?:@[A-Za-z0-9_-]+\/)?[A-Za-z0-9_-][A-Za-z0-9_.-]*$/);
    assert.match(version, /^[0-9A-Za-z.-]+$/);
    const directory = join(cwd, 'node_modules', name);
    const files = await readdir(directory, { withFileTypes: true });
    const notices = files.filter(
      (file) => file.isFile() && /^(?:licen[cs]e|copying|notice)(?:[-_.]|$)/i.test(file.name),
    );
    assert(notices.length > 0, `No license notice supplied by ${name}@${version}`);
    for (const notice of notices) {
      await copyFile(
        join(directory, notice.name),
        join(licenses, `${name.replace('/', '-')}-${version}-${notice.name}`),
      );
    }
  }
}

async function dependencies(scratch, executables) {
  // dpkg-shlibdeps resolves the dynamic linker dependencies against the build system.
  await mkdir(join(scratch, 'debian'));
  await writeFile(
    join(scratch, 'debian/control'),
    `Source: ${packageName}\n\nPackage: ${packageName}\nArchitecture: ${architecture.debian}\nDescription: JoinBud Orders Desk\n`,
  );
  const shlibs = query(
    '/usr/bin/dpkg-shlibdeps',
    ['-O', ...executables.map((path) => `-e${path}`)],
    {
      cwd: scratch,
    },
  );
  const linked = /^shlibs:Depends=(.+)$/m.exec(shlibs)?.[1];
  assert(linked, 'No native system dependencies found');
  // GPUI can load the EGL and Vulkan drivers at runtime. Declare a complete OpenGL fallback.
  return [
    ...new Set([
      ...linked.split(', '),
      'libegl1',
      'libegl-mesa0',
      'libgl1',
      'libgl1-mesa-dri',
      'libfontconfig1',
      'libfreetype6',
      'fonts-dejavu-core',
      'xkb-data',
    ]),
  ]
    .sort()
    .join(', ');
}

const release = await readRelease();
const version = release.get('native').version;
const fixtureManifest = await json(join(root, 'tests/fixtures/native/orders-desk/package.json'));
assert.equal(
  fixtureManifest.dependencies['@joinbud/native'],
  version,
  'Archive version must match the fixture',
);
assert.equal(
  query('/usr/bin/dpkg', ['--print-architecture']),
  architecture.debian,
  `dpkg architecture must match the running build process (${target})`,
);
const distribution = await readFile('/etc/os-release', 'utf8');
assert.match(distribution, /^ID=debian$/m, `Build on ${distributionName}`);
assert.match(distribution, /^VERSION_ID="?12"?$/m, `Build on ${distributionName}`);
process.umask(0o022);

assert.equal(
  await sha256(sourceNode),
  expectedNodeSha256,
  'Runtime binary does not match the verified input',
);
const consumer = await mkdtemp(join(tmpdir(), 'joinbud-linux-installer-consumer-'));
let scratch;
try {
  const buildNode = join(consumer, 'runtime/bin', runtimeName);
  await mkdir(dirname(buildNode), { recursive: true });
  await stageExecutable(sourceNode, buildNode);
  assert.equal(await sha256(buildNode), expectedNodeSha256);
  delete process.env.NODE_OPTIONS;
  delete process.env.NODE_PATH;
  assert.equal(
    query(buildNode, [
      bunRuntime ? '-e' : '-p',
      `${bunRuntime ? 'console.log' : ''}([process.versions.bun ?? process.versions.node,process.platform,process.arch].join(" "))`,
    ]),
    `${runtimeVersion} linux ${process.arch}`,
  );
  const { installFixture, linkComputeCrate, packedNativeEnv } = await import('./native-stage2.mjs');
  const packedEnv = packedNativeEnv();
  const env = {
    ...packedEnv,
    PATH: [dirname(buildNode), packedEnv.PATH].filter(Boolean).join(delimiter),
    JOINBUD_NATIVE_CARGO_TARGET_DIR:
      process.env.JOINBUD_NATIVE_CARGO_TARGET_DIR ?? join(root, 'packages/native/host/target'),
  };
  assert.equal(
    query(runtimeName, ['-e', 'console.log(process.execPath)'], { env }),
    await realpath(buildNode),
  );
  const cwd = await installFixture(
    consumer,
    'orders-desk',
    new Map(standalone.map((name) => [`@joinbud/${name}`, release.get(name).path])),
  );
  console.log(
    'Clean Bun install verified the standalone tarballs and their SHA-512 lockfile entries.',
  );
  await linkComputeCrate(cwd);
  // The compute crate's TypeScript declarations are written by analysis.
  for (const task of ['analyze', 'build', 'typecheck']) {
    execFileSync(process.execPath, ['run', task], { cwd, env, stdio: 'inherit' });
  }
  const buildRoot = join(cwd, '.joinbud/native');
  const { generation } = await json(join(buildRoot, 'current.json'));
  assert.match(generation, /^build-[A-Za-z0-9]+$/);
  const compiled = join(buildRoot, generation);
  const manifest = await json(join(compiled, 'manifest.json'));
  assert.equal(manifest.platform, target);
  assert.deepEqual(manifest.runtime, { name: runtimeName, version: runtimeVersion });
  assert.equal(manifest.renderer.name, 'gpui');
  assert.equal(manifest.rust.host, 'joinbud-native-host');
  assert.equal(manifest.rust.compute.server, 'compute-server');
  assert.equal(manifest.javascript.worker, 'worker.cjs');
  assert.equal(manifest.renderer.styles, 'styles.json');
  await verifyOrdersDeskWorker({ cwd, env });

  await mkdir(dirname(destination), { recursive: true });
  scratch = await mkdtemp(join(dirname(destination), '.joinbud-linux-installer-'));
  const payload = join(scratch, 'payload');
  const resources = join(payload, 'usr/lib', packageName);
  const licenses = join(payload, 'usr/share/doc', packageName);
  const desktop = join(payload, 'usr/share/applications', `${desktopId}.desktop`);
  const launcher = join(payload, 'usr/bin', packageName);
  const control = join(payload, 'DEBIAN/control');
  const host = join(resources, manifest.rust.host);
  const runtime = join(resources, 'runtime/bin', runtimeName);
  const calculator = join(resources, manifest.rust.compute.server);
  await Promise.all(
    [licenses, dirname(control), dirname(desktop), dirname(launcher), dirname(runtime)].map(
      (path) => mkdir(path, { recursive: true }),
    ),
  );
  await Promise.all([
    stageExecutable(join(compiled, manifest.rust.host), host),
    stageExecutable(join(compiled, manifest.rust.compute.server), calculator),
    stageExecutable(buildNode, runtime),
    copyFile(
      join(compiled, manifest.javascript.worker),
      join(resources, manifest.javascript.worker),
    ),
    copyFile(join(compiled, manifest.renderer.styles), join(resources, manifest.renderer.styles)),
    copyFile(join(compiled, 'manifest.json'), join(resources, 'build-manifest.json')),
    copyFile(join(compiled, manifest.rust.dependencyGraph), join(resources, 'cargo-tree.txt')),
    copyNotices(cwd, licenses, manifest),
  ]);
  assert.equal(await sha256(runtime), expectedNodeSha256);
  const depends = await dependencies(scratch, [host, runtime, calculator]);
  const recommends = 'at-spi2-core, libvulkan1, mesa-vulkan-drivers';
  const installedSize = query('/usr/bin/du', ['-sk', join(payload, 'usr')]).split(/\s+/)[0];
  assert.match(installedSize, /^[1-9]\d*$/);
  await Promise.all([
    writeFile(
      control,
      `Package: ${packageName}\nVersion: ${version}\nSection: x11\nPriority: optional\nArchitecture: ${architecture.debian}\nMaintainer: JoinBud Contributors\nInstalled-Size: ${installedSize}\nDepends: ${depends}\nRecommends: ${recommends}\nDescription: JoinBud Orders Desk\n A native GPUI Orders Desk for X11 with the ${bunRuntime ? 'Bun' : 'Node.js'} runtime, React worker,\n and Rust compute server bundled.\n`,
    ),
    writeFile(
      desktop,
      `[Desktop Entry]\nVersion=1.0\nType=Application\nName=JoinBud Orders Desk\nExec=/usr/bin/${packageName}\nTryExec=/usr/bin/${packageName}\nTerminal=false\nCategories=Office;\n`,
    ),
    writeFile(
      launcher,
      `#!/bin/sh\nset -eu\nlauncher=$(/usr/bin/readlink -f -- "$0")\nresources=$(/usr/bin/readlink -f -- "\${launcher%/*}/../lib/${packageName}")\nunset NODE_OPTIONS NODE_PATH\nexport JOINBUD_NATIVE_WINDOW=orders-desk\nexec "$resources/joinbud-native-host" "$resources/runtime/bin/${runtimeName}" "$resources/worker.cjs" "" "$resources/styles.json"\n`,
      { mode: 0o755 },
    ),
    writeFile(
      join(licenses, 'copyright'),
      `JoinBud Native is licensed under MIT OR Apache-2.0.\nSee LICENSE-MIT and LICENSE-APACHE in this directory.\nThe bundled ${bunRuntime ? 'Bun' : 'Node.js'} runtime and JavaScript packages carry their own notices.\n`,
    ),
  ]);

  const deliverables = join(scratch, 'deliverables');
  await mkdir(deliverables);
  const name = `JoinBud-Orders-Desk-${version}-${target}.deb`;
  const output = join(deliverables, name);
  execFileSync('/usr/bin/dpkg-deb', ['--root-owner-group', '--build', payload, output], {
    stdio: 'inherit',
  });
  assert.equal(query('/usr/bin/dpkg-deb', ['-f', output, 'Architecture']), architecture.debian);
  assert.equal(query('/usr/bin/dpkg-deb', ['-f', output, 'Version']), version);
  const digest = await sha256(output);
  const receipt = {
    version,
    platform: manifest.platform,
    distribution: distributionName,
    displayServer: 'X11',
    packageName,
    desktopId,
    package: name,
    sha256: digest,
    signing: { installer: 'unsigned' },
    runtime: { name: runtimeName, version: runtimeVersion, sha256: expectedNodeSha256 },
    installation: {
      launcher: `/usr/bin/${packageName}`,
      resources: `/usr/lib/${packageName}`,
      depends,
      recommends,
    },
    packageArchives: standalone.map((key) => {
      const { filename, sha256 } = release.get(key);
      return { filename, sha256 };
    }),
    consumerLockSha256: await sha256(join(cwd, 'bun.lock')),
  };
  await Promise.all([
    writeFile(join(deliverables, 'SHA256SUMS'), `${digest}  ${name}\n`),
    writeFile(join(deliverables, 'installer-build.json'), `${JSON.stringify(receipt, null, 2)}\n`),
  ]);
  await rename(deliverables, destination);
  console.log(`Linux ${process.arch} installer: ${join(destination, name)}`);
} finally {
  await rm(consumer, { recursive: true, force: true });
  if (scratch) await rm(scratch, { recursive: true, force: true });
}
