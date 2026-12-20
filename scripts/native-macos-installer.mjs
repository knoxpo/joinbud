import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { verifyOrdersDeskWorker } from '../tests/native/orders-desk.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const displayName = 'JoinBud Orders Desk';
const bundleName = `${displayName}.app`;
const bundleId = 'dev.joinbud.native.ordersdesk';
const packageId = `${bundleId}.pkg`;
const executableName = 'JoinBudOrdersDesk';
const runtimeVersions = { node: '24.17.0', bun: '1.4.5' };
const standalonePackages = [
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
  ...standalonePackages,
  'native-api',
  'native-server',
  'native-vite',
  'native-joinbud',
];
const plistPreamble = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">`;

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
    'Usage: bun scripts/native-macos-installer.mjs --artifacts <Stage 3 archives> --destination <new output directory> (--node-dist <extracted official Node distribution> --node-sha256 <SHA-256 of extracted bin/node> | --runtime bun --bun-binary <official bun> --bun-sha256 <SHA-256 of bun> --bun-license <Bun LICENSE.md>)',
  );
  process.exit(0);
}

const architecture = process.arch;
const machoArchitecture = { arm64: 'arm64', x64: 'x86_64' }[architecture];
assert(process.platform === 'darwin' && machoArchitecture, 'Build with macOS arm64 or x64 Bun');
const platform = `darwin-${architecture}`;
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
const node = bunRuntime
  ? resolve(values['bun-binary'])
  : join(resolve(values['node-dist']), 'bin', 'node');
const runtimeLicense = bunRuntime
  ? { from: resolve(values['bun-license']), to: 'Bun-LICENSE.md' }
  : { from: join(resolve(values['node-dist']), 'LICENSE'), to: 'Node.js-LICENSE.txt' };
const expectedNodeSha256 = values[bunRuntime ? 'bun-sha256' : 'node-sha256'].toLowerCase();

function query(program, args) {
  return execFileSync(program, args, { encoding: 'utf8' }).trim();
}

function command(program, args, options) {
  execFileSync(program, args, { stdio: 'inherit', ...options });
}

async function json(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function sha256(path) {
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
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

function checkMachO(path) {
  assert.equal(
    query('/usr/bin/lipo', ['-archs', path]),
    machoArchitecture,
    `${basename(path)} must be ${machoArchitecture}`,
  );
  const libraries = query('/usr/bin/otool', ['-L', path]);
  for (const line of libraries.split('\n').slice(1)) {
    assert.match(
      line.trim(),
      /^\/(?:usr\/lib|System\/Library)\//,
      `External Mach-O dependency: ${line}`,
    );
  }
  const loadCommands = query('/usr/bin/otool', ['-l', path]);
  const version =
    /^\s*minos\s+(\d+\.\d+(?:\.\d+)?)\s*$/m.exec(loadCommands)?.[1] ??
    /^\s*cmd LC_VERSION_MIN_MACOSX\s*\n\s*cmdsize \d+\s*\n\s*version (\d+\.\d+(?:\.\d+)?)\s*$/m.exec(
      loadCommands,
    )?.[1];
  assert(version, `No Mach-O deployment target for ${basename(path)}`);
  return version;
}

async function copyWorkerLicenses(cwd, licenses, manifest) {
  for (const { name, version } of manifest.javascript.packages) {
    if (name.startsWith('@joinbud/')) continue;
    assert.match(name, /^(?:@[A-Za-z0-9_-]+\/)?[A-Za-z0-9_-][A-Za-z0-9_.-]*$/);
    assert.match(version, /^[0-9A-Za-z.-]+$/);
    const packageDir = join(cwd, 'node_modules', name);
    const entries = await readdir(packageDir, { withFileTypes: true });
    const notices = entries.filter(
      (entry) => entry.isFile() && /^(?:licen[cs]e|copying|notice)(?:[-_.]|$)/i.test(entry.name),
    );
    assert(notices.length > 0, `No license notice supplied by ${name}@${version}`);
    for (const notice of notices) {
      await copyFile(
        join(packageDir, notice.name),
        join(licenses, `${name.replace('/', '-')}-${version}-${notice.name}`),
      );
    }
  }
}

function infoPlist(version, minimumVersion) {
  return `${plistPreamble}
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>${bundleId}</string>
  <key>CFBundleName</key><string>${displayName}</string>
  <key>CFBundleDisplayName</key><string>${displayName}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleExecutable</key><string>${executableName}</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundleVersion</key><string>${version}</string>
  <key>LSMinimumSystemVersion</key><string>${minimumVersion}</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
`;
}

async function buildPackage(payload, scratch, output, version, minimumVersion) {
  const components = join(scratch, 'components.plist');
  await writeFile(
    components,
    `${plistPreamble}
<plist version="1.0"><array><dict>
  <key>RootRelativeBundlePath</key><string>${bundleName}</string>
  <key>BundleIsRelocatable</key><false/>
  <key>BundleHasStrictIdentifier</key><true/>
  <key>BundleIsVersionChecked</key><true/>
  <key>BundleOverwriteAction</key><string>upgrade</string>
</dict></array></plist>
`,
  );
  const component = 'orders-desk-component.pkg';
  command('/usr/bin/pkgbuild', [
    '--root',
    payload,
    '--component-plist',
    components,
    '--identifier',
    packageId,
    '--version',
    version,
    '--install-location',
    '/Applications',
    join(scratch, component),
  ]);
  const distribution = join(scratch, 'Distribution.xml');
  await writeFile(
    distribution,
    `<?xml version="1.0" encoding="UTF-8"?>
<installer-gui-script minSpecVersion="2">
  <title>${displayName} ${version}</title>
  <options customize="never" require-scripts="false" hostArchitectures="${machoArchitecture}"/>
  <domains enable_anywhere="false" enable_currentUserHome="true" enable_localSystem="false"/>
  <allowed-os-versions><os-version min="${minimumVersion}"/></allowed-os-versions>
  <choices-outline><line choice="orders-desk"/></choices-outline>
  <choice id="orders-desk" title="${displayName}" visible="false">
    <pkg-ref id="${packageId}"/>
  </choice>
  <pkg-ref id="${packageId}" version="${version}">${component}</pkg-ref>
</installer-gui-script>
`,
  );
  command('/usr/bin/productbuild', [
    '--distribution',
    distribution,
    '--package-path',
    scratch,
    output,
  ]);
}

assert.equal(
  await sha256(node),
  expectedNodeSha256,
  'Runtime binary does not match the verified input',
);
const nodeMinimum = checkMachO(node);
const release = await readRelease();
const version = release.get('native').version;
const fixtureManifest = await json(join(root, 'tests/fixtures/native/orders-desk/package.json'));
assert.equal(
  fixtureManifest.dependencies['@joinbud/native'],
  version,
  'Archive version must match the fixture',
);

const clean = await mkdtemp(join(tmpdir(), 'joinbud-macos-installer-consumer-'));
let scratch;
try {
  const buildRuntime = join(clean, 'runtime/bin', runtimeName);
  await mkdir(dirname(buildRuntime), { recursive: true });
  await copyFile(node, buildRuntime);
  const upstreamSignature = spawnSync('/usr/bin/codesign', ['--verify', '--strict', buildRuntime]);
  if (upstreamSignature.error) throw upstreamSignature.error;
  const runtimeSigning =
    upstreamSignature.status === 0
      ? 'upstream signature preserved'
      : 'ad hoc with upstream entitlements';
  if (upstreamSignature.status !== 0) {
    command('/usr/bin/codesign', [
      '--force',
      '--sign',
      '-',
      '--timestamp=none',
      '--preserve-metadata=entitlements',
      buildRuntime,
    ]);
  }
  command('/usr/bin/codesign', ['--verify', '--strict', buildRuntime]);
  const bundledNodeSha256 = await sha256(buildRuntime);
  process.env.PATH = [dirname(buildRuntime), process.env.PATH].filter(Boolean).join(delimiter);
  delete process.env.NODE_OPTIONS;
  delete process.env.NODE_PATH;
  assert.equal(
    query(buildRuntime, [
      bunRuntime ? '-e' : '-p',
      `${bunRuntime ? 'console.log' : ''}([process.versions.bun ?? process.versions.node,process.platform,process.arch].join(" "))`,
    ]),
    `${runtimeVersion} darwin ${architecture}`,
  );
  const { installFixture, linkComputeCrate, packedNativeEnv } = await import('./native-stage2.mjs');
  const env = {
    ...packedNativeEnv(),
    JOINBUD_NATIVE_CARGO_TARGET_DIR:
      process.env.JOINBUD_NATIVE_CARGO_TARGET_DIR ?? join(root, 'packages/native/host/target'),
  };
  await mkdir(dirname(destination), { recursive: true });
  scratch = await mkdtemp(join(dirname(destination), '.joinbud-macos-installer-'));
  const cwd = await installFixture(
    clean,
    'orders-desk',
    new Map(standalonePackages.map((name) => [`@joinbud/${name}`, release.get(name).path])),
  );
  console.log(
    'Clean Bun install verified the standalone tarballs and their SHA-512 lockfile entries.',
  );
  await linkComputeCrate(cwd);
  // The compute crate's TypeScript declarations are written by analysis.
  for (const task of ['analyze', 'build', 'typecheck']) {
    command(process.execPath, ['run', task], { cwd, env });
  }
  const buildRoot = join(cwd, '.joinbud/native');
  const { generation } = await json(join(buildRoot, 'current.json'));
  assert.match(generation, /^build-[A-Za-z0-9]+$/);
  const compiled = join(buildRoot, generation);
  const manifest = await json(join(compiled, 'manifest.json'));
  assert.equal(manifest.platform, platform);
  assert.deepEqual(manifest.runtime, { name: runtimeName, version: runtimeVersion });
  assert.equal(manifest.renderer.name, 'gpui');
  assert.equal(manifest.rust.host, 'joinbud-native-host');
  assert.equal(manifest.rust.compute.server, 'compute-server');
  assert.equal(manifest.javascript.worker, 'worker.cjs');
  assert.equal(manifest.renderer.styles, 'styles.json');
  await verifyOrdersDeskWorker({ cwd, env });

  const payload = join(scratch, 'payload');
  const app = join(payload, bundleName);
  const contents = join(app, 'Contents');
  const executables = join(contents, 'MacOS');
  const resources = join(contents, 'Resources');
  // The bundle's executable is a launcher that starts the host with the bundled runtime.
  const launcher = join(executables, executableName);
  const host = join(resources, manifest.rust.host);
  const runtime = join(resources, 'runtime/bin', runtimeName);
  const calculator = join(resources, manifest.rust.compute.server);
  const licenses = join(resources, 'licenses');
  await Promise.all([
    mkdir(executables, { recursive: true }),
    mkdir(dirname(runtime), { recursive: true }),
    mkdir(licenses, { recursive: true }),
  ]);
  await Promise.all([
    copyFile(join(compiled, manifest.rust.host), host),
    copyFile(join(compiled, manifest.rust.compute.server), calculator),
    writeFile(
      launcher,
      `#!/bin/sh\nset -eu\nresources=$(cd -- "$(dirname -- "$0")/../Resources" && pwd -P)\nunset NODE_OPTIONS NODE_PATH\nexport JOINBUD_NATIVE_WINDOW=orders-desk\nexec "$resources/${manifest.rust.host}" "$resources/runtime/bin/${runtimeName}" "$resources/worker.cjs" "" "$resources/styles.json"\n`,
      { mode: 0o755 },
    ),
    copyFile(
      join(compiled, manifest.javascript.worker),
      join(resources, manifest.javascript.worker),
    ),
    copyFile(join(compiled, manifest.renderer.styles), join(resources, manifest.renderer.styles)),
    copyFile(buildRuntime, runtime),
    copyFile(runtimeLicense.from, join(licenses, runtimeLicense.to)),
    copyFile(join(root, 'LICENSE-MIT'), join(licenses, 'LICENSE-MIT')),
    copyFile(join(root, 'LICENSE-APACHE'), join(licenses, 'LICENSE-APACHE')),
    copyFile(join(compiled, 'manifest.json'), join(resources, 'build-manifest.json')),
    copyFile(join(compiled, 'cargo-tree.txt'), join(resources, 'cargo-tree.txt')),
    copyWorkerLicenses(cwd, licenses, manifest),
  ]);
  const minimumVersion = [nodeMinimum, checkMachO(host), checkMachO(calculator)]
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .at(-1);
  await writeFile(join(contents, 'Info.plist'), infoPlist(version, minimumVersion));
  command('/usr/bin/plutil', ['-lint', join(contents, 'Info.plist')]);
  assert.equal(
    await sha256(runtime),
    bundledNodeSha256,
    'Bundled runtime must match the verified build runtime',
  );
  command('/usr/bin/codesign', ['--verify', '--strict', runtime]);
  for (const binary of [host, calculator]) {
    command('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', binary]);
  }
  command('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', app]);
  command('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);

  const deliverables = join(scratch, 'deliverables');
  await mkdir(deliverables);
  const pkg = `JoinBud-Orders-Desk-${version}-macos-${architecture}.pkg`;
  const output = join(deliverables, pkg);
  await buildPackage(payload, scratch, output, version, minimumVersion);
  const packageSha256 = await sha256(output);
  const receipt = {
    version,
    platform: manifest.platform,
    bundleId,
    packageId,
    package: pkg,
    sha256: packageSha256,
    installation: `~/Applications/${bundleName}`,
    minimumMacOS: minimumVersion,
    signing: { app: 'ad hoc', runtime: runtimeSigning, installer: 'unsigned' },
    runtime: {
      name: runtimeName,
      version: runtimeVersion,
      sourceSha256: expectedNodeSha256,
      bundledSha256: bundledNodeSha256,
    },
    packageArchives: standalonePackages.map((name) => {
      const { filename, sha256 } = release.get(name);
      return { filename, sha256 };
    }),
    consumerLockSha256: await sha256(join(cwd, 'bun.lock')),
  };
  await Promise.all([
    writeFile(join(deliverables, 'SHA256SUMS'), `${packageSha256}  ${pkg}\n`),
    writeFile(join(deliverables, 'installer-build.json'), `${JSON.stringify(receipt, null, 2)}\n`),
  ]);
  await rename(deliverables, destination);
  console.log(`macOS ${architecture} installer: ${join(destination, pkg)}`);
} finally {
  await rm(clean, { recursive: true, force: true });
  if (scratch) await rm(scratch, { recursive: true, force: true });
}
