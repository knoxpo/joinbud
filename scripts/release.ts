/**
 * Version, bundle, verify and publish Joinbud release artifacts.
 *
 *   bun scripts/release.ts version <x.y.z>   bump every manifest and date the CHANGELOG.md section
 *   bun scripts/release.ts check             verify all versions agree and CHANGELOG.md covers them
 *   bun scripts/release.ts status            unreleased entries, commits since the last tag, next version
 *   bun scripts/release.ts notes             print this version's CHANGELOG.md section
 *   bun scripts/release.ts npm               pack the framework packages and @joinbud/cli
 *   bun scripts/release.ts native            build this host's CLI archive and npm platform package
 *   bun scripts/release.ts editors           package the VS Code .vsix and the Zed component
 *   bun scripts/release.ts sums              write SHA256SUMS for the GitHub release assets
 *   bun scripts/release.ts all               npm + native + editors + sums
 *   bun scripts/release.ts smoke             install the host artifacts into a scratch app and use them
 *   bun scripts/release.ts publish [--yes]   publish everything in dist/release (dry run without --yes)
 *
 * Artifacts are written to dist/release/{npm,github,vscode,zed}. CI builds `native` once per
 * platform, gathers every artifact, then runs `sums` and `publish`.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { cutReleaseFile, releaseNotes, suggestVersion, unreleasedNotes } from './changelog';
import { frameworkPackages } from './framework-packages';
import { nativeEnvironment } from './native-env';

const root = resolve(import.meta.dir, '..');
const out = join(root, 'dist/release');
const dirs = {
  npm: join(out, 'npm'),
  github: join(out, 'github'),
  vscode: join(out, 'vscode'),
  zed: join(out, 'zed'),
};
const packages = frameworkPackages(join(root, 'packages'));
const cliPackage = join(root, 'npm/cli');
const decoratorsPackage = join(root, 'packages/decorators');
const licenses = ['LICENSE-MIT', 'LICENSE-APACHE'];

/** Release target triples and the npm platform packages that carry them. */
const platforms: Record<
  string,
  { npm: string; os: string; cpu: string; libc?: string; exe: string }
> = {
  'aarch64-apple-darwin': { npm: 'darwin-arm64', os: 'darwin', cpu: 'arm64', exe: '' },
  'x86_64-apple-darwin': { npm: 'darwin-x64', os: 'darwin', cpu: 'x64', exe: '' },
  'aarch64-unknown-linux-gnu': {
    npm: 'linux-arm64-gnu',
    os: 'linux',
    cpu: 'arm64',
    libc: 'glibc',
    exe: '',
  },
  'x86_64-unknown-linux-gnu': {
    npm: 'linux-x64-gnu',
    os: 'linux',
    cpu: 'x64',
    libc: 'glibc',
    exe: '',
  },
  'x86_64-pc-windows-msvc': { npm: 'win32-x64', os: 'win32', cpu: 'x64', exe: '.exe' },
};

/** Resolve a dev dependency's CLI from its package.json `bin`, failing if the file is missing. */
function packageBin(name: string, bin: string) {
  const dir = join(root, 'node_modules', name);
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const entry = typeof manifest.bin === 'string' ? manifest.bin : manifest.bin?.[bin];
  assert(entry, `${name} declares no "${bin}" bin`);
  const path = join(dir, entry);
  assert(existsSync(path), `${name} bin ${entry} is missing; run bun install`);
  return path;
}

function run(cmd: string[], cwd = root, env: Record<string, string | undefined> = process.env) {
  const result = Bun.spawnSync(cmd, { cwd, env, stdout: 'inherit', stderr: 'inherit' });
  assert.equal(result.exitCode, 0, `${cmd.join(' ')} failed in ${cwd}`);
}
function capture(cmd: string[], cwd = root, env: Record<string, string | undefined> = process.env) {
  const result = Bun.spawnSync(cmd, { cwd, env, stdout: 'pipe', stderr: 'pipe' });
  assert.equal(result.exitCode, 0, `${cmd.join(' ')}: ${result.stderr}`);
  return result.stdout.toString().trim();
}
function readJson(file: string) {
  return JSON.parse(readFileSync(file, 'utf8'));
}
function writeJson(file: string, value: unknown) {
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}
function sha256(file: string) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}
function fresh(dir: string) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
}

const cargoManifests = [
  ...readdirSync(join(root, 'crates')).map((name) => join(root, 'crates', name, 'Cargo.toml')),
  join(root, 'editors/zed/Cargo.toml'),
  // The compute SDK crates share one workspace version.
  join(root, 'compute/Cargo.toml'),
];
const tomlVersion = /^version = "([^"]+)"/m;

/** Every version that must match, keyed by the file that declares it. */
function versions() {
  const found: Record<string, string> = {};
  for (const directory of packages.values()) {
    const file = join(directory, 'package.json');
    found[relative(root, file)] = readJson(file).version;
  }
  const cli = readJson(join(cliPackage, 'package.json'));
  found['npm/cli/package.json'] = cli.version;
  for (const [name, version] of Object.entries(cli.optionalDependencies as Record<string, string>))
    found[`npm/cli optionalDependencies ${name}`] = version;
  const decorators = readJson(join(decoratorsPackage, 'package.json'));
  for (const [name, version] of Object.entries(
    decorators.optionalDependencies as Record<string, string>,
  ))
    found[`packages/decorators optionalDependencies ${name}`] = version;
  found['editors/vscode/package.json'] = readJson(
    join(root, 'editors/vscode/package.json'),
  ).version;
  found['editors/zed/extension.toml'] =
    readFileSync(join(root, 'editors/zed/extension.toml'), 'utf8').match(tomlVersion)?.[1] ?? '';
  for (const file of cargoManifests)
    found[file.slice(root.length + 1)] = readFileSync(file, 'utf8').match(tomlVersion)?.[1] ?? '';
  return found;
}
export function releaseVersion() {
  const found = versions();
  const distinct = new Set(Object.values(found));
  assert.equal(
    distinct.size,
    1,
    `Versions disagree:\n${Object.entries(found)
      .map(([file, v]) => `  ${v}  ${file}`)
      .join('\n')}`,
  );
  const version = [...distinct][0];
  releaseNotes(version);
  return version;
}

function setVersion(version: string) {
  assert.match(version, /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/, 'Use a semver version such as 0.1.0');
  cutReleaseFile(version);
  for (const directory of packages.values()) {
    const file = join(directory, 'package.json');
    const manifest = readJson(file);
    // @joinbud/decorators pins its Node-API platform packages to the same release.
    for (const dep of Object.keys(manifest.optionalDependencies ?? {}))
      manifest.optionalDependencies[dep] = version;
    writeJson(file, { ...manifest, version });
  }
  const cliFile = join(cliPackage, 'package.json');
  const cli = readJson(cliFile);
  cli.version = version;
  for (const name of Object.keys(cli.optionalDependencies))
    cli.optionalDependencies[name] = version;
  writeJson(cliFile, cli);
  const vscodeFile = join(root, 'editors/vscode/package.json');
  writeJson(vscodeFile, { ...readJson(vscodeFile), version });
  for (const file of [join(root, 'editors/zed/extension.toml'), ...cargoManifests])
    writeFileSync(file, readFileSync(file, 'utf8').replace(tomlVersion, `version = "${version}"`));
  run(['cargo', 'update', '--workspace', '--offline'], root, nativeEnvironment);
  // Each Cargo workspace has its own lock file, and CI builds all of them with --locked.
  for (const manifest of ['editors/zed/Cargo.toml', 'compute/Cargo.toml'])
    run(
      ['cargo', 'update', '--workspace', '--offline', '--manifest-path', manifest],
      root,
      nativeEnvironment,
    );
  // bun.lock records the pinned platform packages, and CI installs with --frozen-lockfile.
  run([process.execPath, 'install', '--lockfile-only', '--ignore-scripts']);
  assert.equal(releaseVersion(), version);
  console.log(`All manifests now at ${version}. Review the diff, then commit and tag v${version}.`);
}

/** Read a packed tarball's package.json without unpacking it to disk. */
function packedManifest(tarball: string) {
  return JSON.parse(capture(['tar', '-xOzf', tarball, 'package/package.json']));
}
function pack(directory: string) {
  for (const file of licenses) copyFileSync(join(root, file), join(directory, file));
  const name = capture(
    [process.execPath, 'pm', 'pack', '--quiet', '--ignore-scripts', '--destination', dirs.npm],
    directory,
  )
    .split('\n')
    .at(-1);
  assert(name, `bun pm pack printed no tarball name in ${directory}`);
  const tarball = resolve(dirs.npm, basename(name));
  assert(existsSync(tarball), `bun pm pack did not write ${tarball}`);
  const manifest = packedManifest(tarball);
  for (const section of ['dependencies', 'peerDependencies', 'optionalDependencies'])
    for (const [dep, spec] of Object.entries((manifest[section] ?? {}) as Record<string, string>))
      assert(!spec.startsWith('workspace:'), `${manifest.name} ${section}.${dep} is ${spec}`);
  assert(!manifest.private, `${manifest.name} is private`);
  const files = capture(['tar', '-tzf', tarball]);
  for (const file of licenses)
    assert(files.includes(`package/${file}`), `${tarball} lacks ${file}`);
  return tarball;
}

function npmPackages() {
  const version = releaseVersion();
  fresh(dirs.npm);
  run([process.execPath, 'run', 'build:packages']);
  for (const [name, dir] of packages) {
    const targets = (value: unknown): string[] =>
      typeof value === 'string'
        ? [value]
        : Object.values((value ?? {}) as Record<string, unknown>).flatMap(targets);
    for (const target of targets(readJson(join(dir, 'package.json')).exports))
      assert(existsSync(join(dir, target)), `${name} export ${target} was not built`);
    console.log(`packed ${basename(pack(dir))}`);
  }
  console.log(`packed ${basename(pack(cliPackage))}`);
  return version;
}

function hostTriple() {
  const host = capture(['rustc', '-vV'], root, nativeEnvironment).match(/^host: (.+)$/m)?.[1];
  assert(host, 'rustc -vV reported no host triple');
  return host;
}

/** Build the release CLI for this host into a GitHub archive and an npm platform package. */
function native() {
  const version = releaseVersion();
  const triple = process.env.JOINBUD_TARGET ?? hostTriple();
  const platform = platforms[triple];
  assert(platform, `No release platform for ${triple}`);
  // `joinbud gate serve` contains the console, so it is built first.
  run([process.execPath, 'run', 'build:gate-console'], root, nativeEnvironment);
  run(['cargo', 'build', '--workspace', '--release', '--locked', '--target', triple], root, {
    ...nativeEnvironment,
    JOINBUD_GATE_CONSOLE: 'required',
  });
  const built = join(root, 'target', triple, 'release');
  const tools = ['joinbud', 'joinbud-compiler'].map((name) => name + platform.exe);

  mkdirSync(dirs.github, { recursive: true });
  const stage = mkdtempSync(join(tmpdir(), 'joinbud-archive-'));
  for (const tool of tools) copyFileSync(join(built, tool), join(stage, tool));
  for (const file of licenses) copyFileSync(join(root, file), join(stage, file));
  const archive = join(
    dirs.github,
    `joinbud-${version}-${triple}.${platform.os === 'win32' ? 'zip' : 'tar.gz'}`,
  );
  rmSync(archive, { force: true });
  run(
    platform.os === 'win32'
      ? ['tar', '-a', '-cf', archive, ...tools, ...licenses]
      : ['tar', '-czf', archive, ...tools, ...licenses],
    stage,
  );
  rmSync(stage, { recursive: true, force: true });

  const name = `@joinbud/cli-${platform.npm}`;
  const pkgDir = join(out, 'platform', platform.npm);
  fresh(pkgDir);
  for (const tool of tools) copyFileSync(join(built, tool), join(pkgDir, tool));
  writeJson(join(pkgDir, 'package.json'), {
    name,
    version,
    description: `The Joinbud CLI for ${platform.npm}.`,
    license: 'MIT OR Apache-2.0',
    repository: { type: 'git', url: 'git+https://github.com/knoxpo/joinbud.git' },
    os: [platform.os],
    cpu: [platform.cpu],
    ...(platform.libc && { libc: [platform.libc] }),
    files: [...tools, ...licenses],
    preferUnplugged: true,
    publishConfig: { access: 'public', provenance: true },
  });
  mkdirSync(dirs.npm, { recursive: true });
  console.log(`built ${basename(archive)} and packed ${basename(pack(pkgDir))}`);

  // The decorators Node-API addon, so @joinbud/decorators needs neither this CLI nor WASM here.
  const addon = 'joinbud-decorators.node';
  const library =
    platform.os === 'win32'
      ? 'joinbud_decorators_napi.dll'
      : `libjoinbud_decorators_napi.${platform.os === 'darwin' ? 'dylib' : 'so'}`;
  const addonDir = join(out, 'platform', `decorators-${platform.npm}`);
  fresh(addonDir);
  copyFileSync(join(built, library), join(addonDir, addon));
  for (const file of licenses) copyFileSync(join(root, file), join(addonDir, file));
  writeJson(join(addonDir, 'package.json'), {
    name: `@joinbud/decorators-${platform.npm}`,
    version,
    description: `The @joinbud/decorators Node-API addon for ${platform.npm}.`,
    license: 'MIT OR Apache-2.0',
    repository: { type: 'git', url: 'git+https://github.com/knoxpo/joinbud.git' },
    os: [platform.os],
    cpu: [platform.cpu],
    ...(platform.libc && { libc: [platform.libc] }),
    main: addon,
    files: [addon, ...licenses],
    publishConfig: { access: 'public', provenance: true },
  });
  console.log(`packed ${basename(pack(addonDir))}`);
}

async function editors() {
  releaseVersion();
  fresh(dirs.vscode);
  const { packageVscode } = await import('./vscode-package');
  const vsix = await packageVscode();
  copyFileSync(vsix, join(dirs.vscode, basename(vsix)));
  fresh(dirs.zed);
  run([process.execPath, 'scripts/editor-build.ts', 'zed'], root, nativeEnvironment);
  copyFileSync(
    join(root, 'editors/zed/target/wasm32-wasip2/release/joinbud_zed.wasm'),
    join(dirs.zed, 'extension.wasm'),
  );
  copyFileSync(join(root, 'editors/zed/extension.toml'), join(dirs.zed, 'extension.toml'));
  console.log(`packaged ${basename(vsix)} and the Zed component`);
}

function sums() {
  mkdirSync(dirs.github, { recursive: true });
  copyFileSync(join(root, 'scripts/install.sh'), join(dirs.github, 'install.sh'));
  for (const dir of [dirs.vscode])
    if (existsSync(dir))
      for (const file of readdirSync(dir)) copyFileSync(join(dir, file), join(dirs.github, file));
  const assets = readdirSync(dirs.github)
    .filter((file) => file !== 'SHA256SUMS')
    .sort();
  writeFileSync(
    join(dirs.github, 'SHA256SUMS'),
    assets.map((file) => `${sha256(join(dirs.github, file))}  ${file}\n`).join(''),
  );
  console.log(`SHA256SUMS covers ${assets.length} assets`);
}

/** Install the host artifacts the way users would and exercise them. */
function smoke() {
  const version = releaseVersion();
  const triple = process.env.JOINBUD_TARGET ?? hostTriple();
  const platform = platforms[triple];
  const scratch = mkdtempSync(join(tmpdir(), 'joinbud-release-'));
  const tarball = (name: string) => join(dirs.npm, `joinbud-${name}-${version}.tgz`);
  const consumer = join(scratch, 'consumer');
  mkdirSync(consumer);
  const local: Record<string, string> = {
    '@joinbud/cli': `file:${tarball('cli')}`,
    [`@joinbud/cli-${platform.npm}`]: `file:${tarball(`cli-${platform.npm}`)}`,
  };
  for (const name of packages.keys()) local[`@joinbud/${name}`] = `file:${tarball(name)}`;
  writeJson(join(consumer, 'package.json'), {
    name: 'consumer',
    private: true,
    dependencies: local,
    overrides: local,
  });
  run([process.execPath, 'install'], consumer);
  const launcher = join(consumer, 'node_modules/@joinbud/cli/bin/joinbud.js');
  const reported = capture([process.execPath, launcher, '--version'], consumer);
  assert.match(reported, new RegExp(`^joinbud ${version.replaceAll('.', '\\.')} `));
  console.log(`npm launcher: ${reported}`);

  // The CLI scaffolds an application from the packed framework packages.
  const env = { ...process.env, JOINBUD_DEV_ROOT: undefined };
  run([process.execPath, launcher, 'create', 'app', '--packages', dirs.npm], scratch, env);
  run([process.execPath, 'install'], join(scratch, 'app'), env);
  run([process.execPath, launcher, 'check'], join(scratch, 'app'), env);
  // A native app from the same packages: analysis and TypeScript only, no window or Cargo build.
  run(
    [process.execPath, launcher, 'create', 'desk', '--target', 'native', '--packages', dirs.npm],
    scratch,
    env,
  );
  run([process.execPath, 'install', '--ignore-scripts'], join(scratch, 'desk'), env);
  run([process.execPath, launcher, 'check'], join(scratch, 'desk'), env);

  // The install script verifies the checksum and installs from the release assets.
  const prefix = join(scratch, 'prefix');
  run(['sh', join(dirs.github, 'install.sh')], scratch, {
    ...process.env,
    JOINBUD_BASE_URL: `file://${dirs.github}`,
    JOINBUD_VERSION: version,
    JOINBUD_INSTALL: prefix,
  });
  assert.match(capture([join(prefix, 'bin/joinbud'), '--version']), /^joinbud /);
  rmSync(scratch, { recursive: true, force: true });
  console.log(
    'Smoke test passed: npm launcher, web and native create/check from packed packages and install.sh.',
  );
}

/** Publish gathered artifacts. Without --yes every command runs in dry-run mode. */
function publish() {
  const live = process.argv.includes('--yes');
  const version = releaseVersion();
  // Platform binaries first, then framework packages, and the launcher that depends on both last.
  const cliTarball = `joinbud-cli-${version}.tgz`;
  const decoratorsTarball = `joinbud-decorators-${version}.tgz`;
  const rank = (file: string) =>
    file === cliTarball
      ? 2
      : file.startsWith('joinbud-cli-') ||
          (file.startsWith('joinbud-decorators-') && file !== decoratorsTarball)
        ? 0
        : 1;
  const sorted = readdirSync(dirs.npm)
    .filter((file) => file.endsWith('.tgz'))
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  for (const platform of Object.values(platforms))
    for (const prefix of ['cli', 'decorators'])
      assert(
        sorted.includes(`joinbud-${prefix}-${platform.npm}-${version}.tgz`),
        `Missing ${prefix} platform package for ${platform.npm}; gather every native job first`,
      );
  const tag = version.includes('-') ? 'next' : 'latest';
  for (const file of sorted) {
    // `joinbud-cli-darwin-arm64-0.1.0.tgz` is `@joinbud/cli-darwin-arm64`. Versions already on npm
    // are skipped, so a run that failed part-way can be repeated.
    const name = `@joinbud/${file.slice('joinbud-'.length, -`-${version}.tgz`.length)}`;
    const existing = Bun.spawnSync(['npm', 'view', `${name}@${version}`, 'version'], {
      stdout: 'pipe',
      stderr: 'ignore',
    });
    if (existing.exitCode === 0 && existing.stdout.toString().trim() === version) {
      console.log(`${name}@${version} is already published; skipping.`);
      continue;
    }
    run([
      'npm',
      'publish',
      join(dirs.npm, file),
      '--access',
      'public',
      '--tag',
      tag,
      ...(live && process.env.CI ? ['--provenance'] : []),
      ...(live ? [] : ['--dry-run']),
    ]);
  }
  const vsix = readdirSync(dirs.vscode).find((file) => file.endsWith('.vsix'));
  assert(vsix, 'Missing .vsix; run the editors step');
  const vsce = packageBin('@vscode/vsce', 'vsce');
  const ovsx = packageBin('ovsx', 'ovsx');
  // Both CLIs must start before anything is published, so a broken entry point fails the dry run.
  for (const cli of [vsce, ovsx]) run([process.execPath, cli, '--version']);
  const packagePath = join(dirs.vscode, vsix);
  if (live) {
    // In GitHub Actions the Marketplace accepts the job's OIDC identity through the publisher's
    // trusted publishing policy, so no token is stored. A local publish still uses VSCE_PAT.
    const marketplaceAuth = process.env.GITHUB_ACTIONS === 'true' ? ['--oidc'] : [];
    if (!marketplaceAuth.length)
      assert(process.env.VSCE_PAT, 'Set VSCE_PAT to publish to the VS Code Marketplace locally');
    run([
      process.execPath,
      vsce,
      'publish',
      ...marketplaceAuth,
      '--skip-duplicate',
      '--packagePath',
      packagePath,
    ]);
    assert(process.env.OVSX_PAT, 'Set OVSX_PAT to publish to Open VSX');
    run([process.execPath, ovsx, 'publish', '--skip-duplicate', packagePath]);
  } else {
    console.log(`dry run: would publish ${vsix} to the VS Code Marketplace and Open VSX`);
  }
  console.log(
    live
      ? `Published ${version}. Create the GitHub release from dist/release/github and open the Zed registry PR (docs/releasing.md).`
      : 'Dry run complete. Rerun with --yes to publish.',
  );
}

/** What is waiting to ship: unreleased changelog entries and the commits since the last tag. */
function status() {
  const version = releaseVersion();
  const git = (...args: string[]) => {
    const result = Bun.spawnSync(['git', ...args], { cwd: root });
    return result.exitCode === 0 ? result.stdout.toString().trim() : '';
  };
  const tag = git('describe', '--tags', '--abbrev=0', '--match', 'v*');
  const range = tag ? [`${tag}..HEAD`] : [];
  const commits = git('log', '--oneline', '--no-merges', ...range)
    .split('\n')
    .filter(Boolean);
  // Paths whose changes reach users through a release. Native packages ship on their own track.
  const shipped = git(
    'log',
    '--oneline',
    '--no-merges',
    ...range,
    '--',
    'packages',
    'crates',
    'editors',
    'npm',
    ':!packages/native*',
  )
    .split('\n')
    .filter(Boolean);
  const notes = unreleasedNotes();
  const entries = notes.split('\n').filter((line) => line.startsWith('- ')).length;
  const next = suggestVersion(version, notes);

  console.log(`Current version: ${version}${tag ? ` (last tag ${tag})` : ' (no release tag yet)'}`);
  console.log(
    `Commits since then: ${commits.length}, of which ${shipped.length} change shipped code`,
  );
  for (const line of shipped.slice(0, 20)) console.log(`  ${line}`);
  if (shipped.length > 20) console.log(`  ... and ${shipped.length - 20} more`);
  console.log(`\nUnreleased entries in CHANGELOG.md: ${entries}`);
  if (notes) console.log(`\n${notes}\n`);
  if (next)
    console.log(`Suggested next version: ${next}\n  bun scripts/release.ts version ${next}`);
  else if (shipped.length)
    console.log('Shipped code changed, but CHANGELOG.md has nothing under "## Unreleased".');
  else console.log('Nothing to release.');
}

const command = process.argv[2];
const commands: Record<string, () => unknown> = {
  version: () => setVersion(process.argv[3] ?? ''),
  check: () => console.log(releaseVersion()),
  status,
  notes: () => console.log(releaseNotes(releaseVersion())),
  npm: npmPackages,
  native,
  editors,
  sums,
  all: async () => {
    npmPackages();
    native();
    await editors();
    sums();
  },
  smoke,
  publish,
};
if (import.meta.main) {
  assert(
    command && command in commands,
    `Usage: bun scripts/release.ts ${Object.keys(commands).join('|')}`,
  );
  await commands[command]();
}
