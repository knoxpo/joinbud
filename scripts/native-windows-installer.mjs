import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import {
  access,
  copyFile,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { verifyOrdersDeskWorker } from '../tests/native/orders-desk.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const application = 'JoinBud Orders Desk';
const desktopId = 'dev.joinbud.native.ordersdesk';
const runtimeVersions = { node: '24.17.0', bun: '1.4.5' };
const toolchain = '1.100.1';
const targets = {
  x64: { machine: 0x8664, rust: 'x86_64-pc-windows-msvc', tool: 'makensis', extension: 'exe' },
  arm64: { machine: 0xaa64, rust: 'aarch64-pc-windows-msvc', tool: 'wix', extension: 'msi' },
};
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
    makensis: { type: 'string' },
    wix: { type: 'string' },
    dotnet: { type: 'string' },
    destination: { type: 'string' },
    help: { type: 'boolean' },
  },
});

if (values.help) {
  console.log(
    'Usage: bun scripts/native-windows-installer.mjs --artifacts <Stage 3 archives> --destination <new output directory> (--node-dist <extracted official Node distribution> --node-sha256 <SHA-256 of extracted node.exe> | --runtime bun --bun-binary <official bun.exe> --bun-sha256 <SHA-256 of bun.exe> --bun-license <Bun LICENSE.md>) [--makensis <makensis.exe> for x64 | --wix <wix.dll> --dotnet <dotnet.exe> for arm64]',
  );
  process.exit(0);
}

const architecture = process.arch;
const target = targets[architecture];
assert(process.platform === 'win32' && target, 'Build with Windows x64 or arm64 Bun');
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
    values[target.tool] &&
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
const runtimeLicense = bunRuntime
  ? { from: resolve(values['bun-license']), to: 'Bun-LICENSE.md' }
  : { from: join(resolve(values['node-dist']), 'LICENSE'), to: 'Node.js-LICENSE.txt' };
const installerTool = await realpath(values[target.tool]);
const arm64 = architecture === 'arm64';
if (arm64) {
  assert(
    extname(installerTool).toLowerCase() === '.dll' && values.dotnet,
    'Pass --wix <wix.dll> and --dotnet <ARM64 dotnet.exe>',
  );
}
const installerHost = arm64 ? await realpath(values.dotnet) : installerTool;
const destination = resolve(values.destination);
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

async function exists(path) {
  return access(path).then(
    () => true,
    (error) => {
      if (error.code === 'ENOENT') return false;
      throw error;
    },
  );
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

async function peHeader(path, machine, optionalMagic) {
  const file = await open(path, 'r');
  try {
    const dos = Buffer.alloc(64);
    assert.equal((await file.read(dos, 0, dos.length, 0)).bytesRead, dos.length, path);
    assert.equal(dos.readUInt16LE(0), 0x5a4d, `${path} is not a Windows executable`);
    const pe = Buffer.alloc(26);
    assert.equal(
      (await file.read(pe, 0, pe.length, dos.readUInt32LE(0x3c))).bytesRead,
      pe.length,
      path,
    );
    assert.equal(pe.readUInt32LE(0), 0x00004550, `${path} is missing the PE signature`);
    assert.equal(pe.readUInt16LE(4), machine, `${path} has the wrong PE machine`);
    assert.equal(pe.readUInt16LE(24), optionalMagic, `${path} has the wrong PE optional header`);
  } finally {
    await file.close();
  }
}

async function stageExecutable(from, to) {
  await peHeader(from, target.machine, 0x20b);
  await copyFile(from, to);
}

async function copyNotices(cwd, licenses, manifest) {
  await Promise.all([
    copyFile(join(root, 'LICENSE-MIT'), join(licenses, 'LICENSE-MIT')),
    copyFile(join(root, 'LICENSE-APACHE'), join(licenses, 'LICENSE-APACHE')),
    copyFile(runtimeLicense.from, join(licenses, runtimeLicense.to)),
  ]);
  for (const { name, version } of manifest.javascript.packages) {
    if (name.startsWith('@joinbud/')) continue;
    assert.match(name, /^(?:@[a-z0-9_.-]+\/)?[a-z0-9_.-]+$/i);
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

async function stageVisualCppRuntime(executables, env) {
  const copied = new Set();
  const pending = [...executables];
  for (const file of pending) {
    const imports = query('dumpbin.exe', ['/DEPENDENTS', file], { env });
    const dlls = [...imports.matchAll(/^[ \t]+([\w.-]+\.dll)[ \t]*\r?$/gim)].map((entry) =>
      entry[1].toLowerCase(),
    );
    assert(dlls.length > 0, `No DLL imports reported for ${file}`);
    for (const dll of dlls) {
      assert(
        !/^(?:vcruntime|msvcp|concrt|vcomp)\d+d(?:_[\w]+)?\.dll$/.test(dll),
        `Debug CRT import: ${dll}`,
      );
      if (!/^(?:vcruntime|msvcp|concrt|vcomp)140(?:_\w+)?\.dll$/.test(dll)) continue;
      const output = join(dirname(file), dll);
      if (copied.has(output)) continue;
      const redist = process.env.VCToolsRedistDir;
      assert(redist, `The ${architecture} MSVC redistributable directory is required for ${dll}`);
      const redistDirectory = join(redist, architecture);
      const folders = (await readdir(redistDirectory, { withFileTypes: true })).filter(
        (entry) => entry.isDirectory() && /^Microsoft\.VC\d+\.CRT$/i.test(entry.name),
      );
      assert.equal(
        folders.length,
        1,
        `Expected one ${architecture} Microsoft Visual C++ CRT directory`,
      );
      await stageExecutable(join(redistDirectory, folders[0].name, dll), output);
      copied.add(output);
      pending.push(output);
    }
  }
  return [...copied];
}

async function payloadFiles(payload) {
  const files = (await readdir(payload, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath.slice(payload.length), entry.name).replace(/^\\/, ''))
    .sort();
  for (const file of files) {
    assert.match(file, /^[a-z0-9@_. \\-]+$/i, `Unsafe installer payload path: ${file}`);
  }
  return files;
}

async function payloadIncludes(scratch, payload) {
  const files = await payloadFiles(payload);
  const install = [];
  const uninstall = [];
  const directories = new Set();
  let payloadBytes = 0;
  let currentDirectory;
  for (const file of files) {
    const containing = dirname(file);
    if (containing !== currentDirectory) {
      currentDirectory = containing;
      install.push(`SetOutPath "$INSTDIR${containing === '.' ? '' : `\\${containing}`}"`);
      if (containing !== '.') directories.add(containing);
    }
    install.push(`File "payload\\${file}"`);
    uninstall.push(`Delete "$INSTDIR\\${file}"`);
    payloadBytes += (await stat(join(payload, file))).size;
  }
  for (const directory of [...directories].sort((a, b) => b.length - a.length)) {
    uninstall.push(`RMDir "$INSTDIR\\${directory}"`);
  }
  await Promise.all([
    writeFile(join(scratch, 'install-payload.nsh'), `${install.join('\n')}\n`),
    writeFile(join(scratch, 'uninstall-payload.nsh'), `${uninstall.join('\n')}\n`),
  ]);
  return Math.ceil(payloadBytes / 1024);
}

async function writeArm64MsiPayload(scratch, payload) {
  const directories = new Map([
    ['.', 'INSTALLFOLDER'],
    ['licenses', 'Licenses'],
    ['resources', 'Resources'],
    ['resources\\runtime', 'Runtime'],
  ]);
  const removal = new Set();
  const components = (await payloadFiles(payload)).map((file) => {
    const directory = directories.get(dirname(file));
    assert(directory, `Unexpected MSI payload directory: ${file}`);
    // WiX needs an explicit component GUID for a file with a per-user registry key path.
    const guidBytes = createHash('sha256')
      .update(`${desktopId}/windows-arm64/${file.toLowerCase()}`)
      .digest()
      .subarray(0, 16);
    guidBytes[6] = (guidBytes[6] & 0x0f) | 0x80;
    guidBytes[8] = (guidBytes[8] & 0x3f) | 0x80;
    const key = guidBytes.toString('hex');
    const guid = key.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '{$1-$2-$3-$4-$5}');
    const id = `Payload_${key}`;
    const fileId = file === `${application}.exe` ? 'OrdersDeskLauncher' : `${id}_File`;
    const remove = removal.has(directory)
      ? ''
      : `\n          <RemoveFolder Id="Remove${directory}" On="uninstall" />`;
    removal.add(directory);
    return `        <Component Id="${id}" Directory="${directory}" Guid="${guid}" Bitness="always64">
          <File Id="${fileId}" Source="payload\\${file}" />
          <RegistryValue Root="HKCU" Key="Software\\JoinBud\\Orders Desk\\ARM64" Name="${id}" Type="integer" Value="1" KeyPath="yes" />${remove}
        </Component>`;
  });
  await writeFile(
    join(scratch, 'payload.wxs'),
    `<?xml version="1.0" encoding="utf-8"?>
<Wix xmlns="http://wixtoolset.org/schemas/v4/wxs">
  <Fragment>
    <ComponentGroup Id="OrdersDeskPayload">
${components.join('\n')}
    </ComponentGroup>
  </Fragment>
</Wix>
`,
  );
}

async function buildInstaller(scratch, payload, output, version) {
  if (architecture === 'x64') {
    const payloadSize = await payloadIncludes(scratch, payload);
    await copyFile(
      join(root, 'scripts/native-windows-installer.nsi'),
      join(scratch, 'installer.nsi'),
    );
    execFileSync(
      installerTool,
      [`/DVERSION=${version}`, `/DPAYLOAD_KIB=${payloadSize}`, 'installer.nsi'],
      {
        cwd: scratch,
        stdio: 'inherit',
      },
    );
    await peHeader(output, 0x014c, 0x10b);
    return;
  }

  await writeArm64MsiPayload(scratch, payload);
  await copyFile(
    join(root, 'scripts/native-windows-arm64-installer.wxs'),
    join(scratch, 'installer.wxs'),
  );
  execFileSync(
    installerHost,
    [
      installerTool,
      'build',
      '-arch',
      'arm64',
      '-d',
      `Version=${version}`,
      '-pdbtype',
      'none',
      '-o',
      output,
      'installer.wxs',
      'payload.wxs',
    ],
    {
      cwd: scratch,
      stdio: 'inherit',
    },
  );
  const script = `
    $ErrorActionPreference = 'Stop'
    $installer = New-Object -ComObject WindowsInstaller.Installer
    $msi = [string]$env:JOINBUD_MSI_PATH
    $summary = $installer.GetType().InvokeMember('SummaryInformation', 'GetProperty', $null, $installer, @($msi, [int]0))
    $template = $summary.GetType().InvokeMember('Property', 'GetProperty', $null, $summary, @(7))
    $schema = $summary.GetType().InvokeMember('Property', 'GetProperty', $null, $summary, @(14))
    @{ template = $template; schema = $schema } | ConvertTo-Json -Compress
  `;
  const powershell = join(
    process.env.SystemRoot,
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  await peHeader(powershell, target.machine, 0x20b);
  const summary = JSON.parse(
    query(
      powershell,
      [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(script, 'utf16le').toString('base64'),
      ],
      {
        env: { ...process.env, JOINBUD_MSI_PATH: output },
      },
    ),
  );
  assert.equal(summary.template, 'Arm64;1033', 'MSI must target native Windows ARM64');
  assert(summary.schema >= 500, 'ARM64 MSI requires Windows Installer schema 500 or newer');
  return summary;
}

assert(!(await exists(destination)), `Output directory already exists: ${destination}`);
if (arm64) {
  await peHeader(installerHost, target.machine, 0x20b);
  await peHeader(
    join(dirname(installerTool), 'runtimes', 'win-arm64', 'native', 'wixnative.exe'),
    target.machine,
    0x20b,
  );
}
const installerVersion = query(installerHost, arm64 ? [installerTool, '--version'] : ['/VERSION']);
if (architecture === 'x64') {
  assert.match(installerVersion, /^v3\.12$/, 'NSIS 3.12 is required');
} else {
  assert.match(installerVersion, /^5\.0\.2(?:\+\S+)?$/, 'WiX 5.0.2 is required');
}
const release = await readRelease();
const version = release.get('native').version;
const fixture = await json(join(root, 'tests/fixtures/native/orders-desk/package.json'));
assert.equal(
  fixture.dependencies['@joinbud/native'],
  version,
  'Archive version must match the fixture',
);
const sourceNode = bunRuntime
  ? resolve(values['bun-binary'])
  : join(resolve(values['node-dist']), 'node.exe');
assert.equal(
  await sha256(sourceNode),
  expectedNodeSha256,
  'Runtime binary does not match the verified input',
);

delete process.env.NODE_OPTIONS;
delete process.env.NODE_PATH;
const rustc = query('rustup.exe', ['which', '--toolchain', toolchain, 'rustc']);
const rustVersion = query(rustc, ['-vV']);
assert.match(rustVersion, /^release: 1\.100\.1\r?$/m);
assert(
  rustVersion.split(/\r?\n/).includes(`host: ${target.rust}`),
  `Expected native ${target.rust} Rust`,
);

const consumer = await mkdtemp(join(tmpdir(), 'joinbud-win-installer-'));
let scratch;
try {
  const buildNode = join(consumer, 'runtime', `${runtimeName}.exe`);
  await mkdir(dirname(buildNode));
  await stageExecutable(sourceNode, buildNode);
  assert.equal(await sha256(buildNode), expectedNodeSha256);
  assert.equal(
    query(buildNode, [
      bunRuntime ? '-e' : '-p',
      `${bunRuntime ? 'console.log' : ''}([process.versions.bun ?? process.versions.node,process.platform,process.arch].join(" "))`,
    ]),
    `${runtimeVersion} win32 ${architecture}`,
  );
  const { installFixture, linkComputeCrate, packedNativeEnv } = await import('./native-stage2.mjs');
  const packedEnv = packedNativeEnv();
  const pathKey = Object.keys(packedEnv).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
  const env = {
    ...packedEnv,
    [pathKey]: [dirname(buildNode), packedEnv[pathKey]].filter(Boolean).join(delimiter),
    JOINBUD_NATIVE_CARGO_TARGET_DIR:
      process.env.JOINBUD_NATIVE_CARGO_TARGET_DIR ?? join(root, 'packages/native/host/target'),
  };
  assert.equal(
    (
      await realpath(query(`${runtimeName}.exe`, ['-e', 'console.log(process.execPath)'], { env }))
    ).toLowerCase(),
    (await realpath(buildNode)).toLowerCase(),
    'The build must invoke the verified bundled runtime',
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
  assert.equal(manifest.platform, `win32-${architecture}`);
  assert.deepEqual(manifest.runtime, { name: runtimeName, version: runtimeVersion });
  assert.equal(manifest.renderer.name, 'gpui');
  assert.equal(manifest.rust.host, 'joinbud-native-host.exe');
  assert.equal(manifest.rust.compute.server, 'compute-server.exe');
  assert.equal(manifest.javascript.worker, 'worker.cjs');
  assert.equal(manifest.renderer.styles, 'styles.json');
  await verifyOrdersDeskWorker({ cwd, env });
  console.log(
    'The packed Orders Desk verified 12,000 rows, filtering, selection, timeline, theme and Rust compute totals.',
  );

  await mkdir(dirname(destination), { recursive: true });
  scratch = await mkdtemp(join(dirname(destination), '.joinbud-windows-installer-'));
  const payload = join(scratch, 'payload');
  const resources = join(payload, 'resources');
  const licenses = join(payload, 'licenses');
  const deliverables = join(scratch, 'deliverables');
  const host = join(resources, manifest.rust.host);
  const calculator = join(resources, manifest.rust.compute.server);
  const runtime = join(resources, 'runtime', `${runtimeName}.exe`);
  const launcher = join(payload, `${application}.exe`);
  await Promise.all(
    [dirname(runtime), licenses, deliverables].map((directory) =>
      mkdir(directory, { recursive: true }),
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
    copyFile(join(compiled, 'cargo-tree.txt'), join(resources, 'cargo-tree.txt')),
    copyNotices(cwd, licenses, manifest),
  ]);
  assert.equal(await sha256(runtime), expectedNodeSha256);
  execFileSync(
    rustc,
    [
      '--edition=2024',
      `--target=${target.rust}`,
      '-Ctarget-feature=+crt-static',
      '-Cstrip=debuginfo',
      '-O',
      join(root, 'scripts/native-windows-launcher.rs'),
      '-o',
      launcher,
    ],
    { env, stdio: 'inherit' },
  );
  await peHeader(launcher, target.machine, 0x20b);
  const redist = await stageVisualCppRuntime([host, calculator, runtime, launcher], env);
  const name = `JoinBud-Orders-Desk-${version}-windows-${architecture}.${target.extension}`;
  const output = join(deliverables, name);
  const msiSummary = await buildInstaller(scratch, payload, output, version);
  const digest = await sha256(output);
  const installedName = msiSummary ? `${application} (ARM64)` : application;
  const receipt = {
    version,
    platform: manifest.platform,
    renderer: 'GPUI / Direct3D 11',
    desktopId,
    package: name,
    sha256: digest,
    signing: { installer: 'unsigned' },
    installer: msiSummary
      ? { tool: 'WiX', version: installerVersion, architecture, ...msiSummary }
      : { tool: 'NSIS', version: installerVersion, architecture: 'x86' },
    runtime: { name: runtimeName, version: runtimeVersion, sha256: expectedNodeSha256 },
    installation: {
      scope: 'current user',
      directory: `%LOCALAPPDATA%\\Programs\\${installedName}`,
      launcher: `${application}.exe`,
      shortcut: `${installedName}.lnk`,
      uninstaller: msiSummary ? 'Windows Installer' : 'Uninstall.exe',
      visualCppRuntime: redist.map((file) => file.slice(payload.length + 1)),
    },
    packageArchives: standalone.map((key) => {
      const { filename, sha256: archiveSha256 } = release.get(key);
      return { filename, sha256: archiveSha256 };
    }),
    consumerLockSha256: await sha256(join(cwd, 'bun.lock')),
  };
  await Promise.all([
    writeFile(join(deliverables, 'SHA256SUMS'), `${digest}  ${name}\n`),
    writeFile(join(deliverables, 'installer-build.json'), `${JSON.stringify(receipt, null, 2)}\n`),
  ]);
  await rename(deliverables, destination);
  console.log(`Windows ${architecture} installer: ${join(destination, name)}`);
} finally {
  const directories = [consumer, scratch].filter(Boolean);
  const cleanup = await Promise.allSettled(
    directories.map((directory) =>
      rm(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }),
    ),
  );
  for (const [index, result] of cleanup.entries()) {
    if (result.status === 'rejected') {
      console.warn(`Could not remove ${directories[index]}: ${result.reason.message}`);
    }
  }
}
