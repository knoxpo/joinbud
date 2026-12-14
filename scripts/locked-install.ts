import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { nativeEnvironment } from './native-env.ts';

const root = resolve(import.meta.dir, '..');
const stage = mkdtempSync(join(tmpdir(), 'joinbud-locked-'));

function stageFile(path: string) {
  const dest = join(stage, path);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(join(root, path), dest);
}

function run(cmd: string[], cwd: string): string {
  const result = Bun.spawnSync(cmd, { cwd, env: nativeEnvironment, stderr: 'inherit' });
  if (result.exitCode !== 0) throw new Error(`Failed: ${cmd.join(' ')} (exit ${result.exitCode})`);
  return result.stdout.toString();
}

try {
  for (const file of [
    'package.json',
    'bunfig.toml',
    'bun.lock',
    'Cargo.toml',
    'Cargo.lock',
    'rust-toolchain.toml',
  ])
    stageFile(file);
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const jsManifests: string[] = [];
  for (const pattern of pkg.workspaces as string[]) {
    for (const manifest of new Bun.Glob(`${pattern}/package.json`).scanSync(root)) {
      stageFile(manifest);
      jsManifests.push(manifest);
    }
  }
  const metadata = JSON.parse(
    run(['cargo', 'metadata', '--format-version', '1', '--locked', '--offline', '--no-deps'], root),
  );
  for (const crate of metadata.packages) {
    stageFile(relative(root, crate.manifest_path));
    // Cargo discovers implicit crate targets on disk even for fetch-only checks.
    for (const target of crate.targets) stageFile(relative(root, target.src_path));
  }

  const cacheDir = resolve(root, process.env.BUN_INSTALL_CACHE_DIR ?? '.cache/bun');
  process.stdout.write(
    run(
      [
        process.execPath,
        'install',
        '--frozen-lockfile',
        '--offline',
        '--ignore-scripts',
        '--cache-dir',
        cacheDir,
      ],
      stage,
    ),
  );
  // Resolve installed direct deps from each consumer. An empty node_modules directory cannot pass.
  for (const manifest of ['package.json', ...jsManifests]) {
    const path = join(stage, manifest);
    const consumer = JSON.parse(readFileSync(path, 'utf8'));
    const deps = { ...consumer.dependencies, ...consumer.devDependencies };
    for (const name of Object.keys(deps)) {
      let directory = dirname(path);
      while (!existsSync(join(directory, 'node_modules', name, 'package.json'))) {
        if (directory === stage) throw new Error(`${consumer.name} did not install ${name}`);
        directory = dirname(directory);
      }
    }
  }
  run(['cargo', 'fetch', '--locked', '--offline'], stage);
  for (const lock of ['bun.lock', 'Cargo.lock']) {
    if (!readFileSync(join(stage, lock)).equals(readFileSync(join(root, lock))))
      throw new Error(`${lock} changed`);
  }
  console.log(
    `Verified clean frozen install for ${jsManifests.length} JS workspaces and ${metadata.workspace_members.length} Cargo workspace member(s) using both lockfiles.`,
  );
} finally {
  rmSync(stage, { recursive: true, force: true });
}
