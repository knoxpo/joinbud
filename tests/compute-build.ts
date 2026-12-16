import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createCompilerHost } from '../packages/compiler/src/index';

/** The fixture compute crate used by the compute tests. */
export const crate = resolve(import.meta.dirname, '../compute/fixtures/accounting');
const sdk = resolve(crate, '../../joinbud-compute');
const work = resolve(crate, '../../target/tests');

/**
 * Generate the entry for `live` and compile it for WebAssembly, as an application build will.
 * The work happens under compute/target, where compute/rust-toolchain.toml declares the
 * wasm32 target. Returns undefined, after saying why, when that target cannot be used, so
 * the default toolchain job stays free of any WASM target (PH-01).
 * @param name - Directory name for this entry; reused between runs for caching.
 * @param live - Export ids to export, or "all" for every eligible export.
 * @param from - Compute crate to build; the fixture by default.
 * @returns The compiled module bytes.
 */
export async function compileEntry(
  name: string,
  live: readonly string[] | 'all',
  from: string = crate,
) {
  const dir = join(work, name);
  mkdirSync(join(dir, 'src'), { recursive: true });
  const host = createCompilerHost();
  try {
    const build = host.beginBuild();
    const ids =
      live === 'all' ? (await host.discoverCompute(from, build)).exports.map((e) => e.id) : live;
    writeFileSync(join(dir, 'src/lib.rs'), (await host.computeEntry([from], ids, build)).source);
  } finally {
    host.close();
  }
  writeFileSync(
    join(dir, 'Cargo.toml'),
    `[workspace]\n\n[package]\nname = "entry"\nversion = "0.0.0"\nedition = "2024"\n\n[lib]\ncrate-type = ["cdylib"]\n\n[dependencies]\naccounting = { path = ${JSON.stringify(from)} }\njoinbud-compute = { path = ${JSON.stringify(sdk)} }\n\n[profile.release]\nopt-level = "s"\nlto = true\npanic = "abort"\nstrip = true\n`,
  );
  try {
    execFileSync(
      'cargo',
      [
        'build',
        '--release',
        '--target',
        'wasm32-unknown-unknown',
        '--target-dir',
        join(work, 'target'),
      ],
      { cwd: dir, stdio: 'pipe' },
    );
  } catch (error) {
    const stderr = String((error as { stderr?: unknown }).stderr ?? error);
    if (
      /can't find crate for `(?:core|std)`|rustup target add|is not installed|could not download/.test(
        stderr,
      )
    ) {
      // A missing target fails the run: a test that returns early would pass without
      // having checked anything. Skipping has to be asked for.
      if (!process.env.JOINBUD_SKIP_COMPUTE_TARGET)
        throw new Error(
          `The wasm32-unknown-unknown target is not installed. Run \`rustup target add wasm32-unknown-unknown\`, or set JOINBUD_SKIP_COMPUTE_TARGET=1 to skip the compute tests.\n${stderr}`,
        );
      console.warn('Skipped: the wasm32-unknown-unknown target is not installed.');
      return undefined;
    }
    throw new Error(stderr);
  }
  return readFileSync(join(work, 'target/wasm32-unknown-unknown/release/entry.wasm'));
}

/**
 * Generate the process entry for every export and build it as a native executable for this
 * machine. No WASM target is involved.
 * @returns Path to the executable.
 */
export async function compileProcess() {
  const dir = join(work, 'process');
  mkdirSync(join(dir, 'src'), { recursive: true });
  const host = createCompilerHost();
  try {
    const build = host.beginBuild();
    const ids = (await host.discoverCompute(crate, build)).exports.map((e) => e.id);
    writeFileSync(
      join(dir, 'src/main.rs'),
      (await host.computeEntry([crate], ids, build, 'process')).source,
    );
  } finally {
    host.close();
  }
  writeFileSync(
    join(dir, 'Cargo.toml'),
    `[workspace]\n\n[package]\nname = "compute-server"\nversion = "0.0.0"\nedition = "2024"\n\n[dependencies]\naccounting = { path = ${JSON.stringify(crate)} }\njoinbud-compute = { path = ${JSON.stringify(sdk)} }\n`,
  );
  execFileSync('cargo', ['build', '--release', '--target-dir', join(work, 'native')], {
    cwd: dir,
    stdio: 'pipe',
  });
  return join(
    work,
    'native/release',
    process.platform === 'win32' ? 'compute-server.exe' : 'compute-server',
  );
}

/**
 * Copy the fixture crate so a test can edit it. The copy depends on the same SDK by an
 * absolute path.
 * @param name - Directory name for the copy.
 * @param edit - Optional change to its `src/lib.rs`.
 * @returns The copy's directory.
 */
export function variantCrate(name: string, edit: (source: string) => string = (s) => s) {
  const dir = join(work, 'crates', name);
  rmSync(dir, { recursive: true, force: true });
  cpSync(crate, dir, { recursive: true });
  const manifest = readFileSync(join(dir, 'Cargo.toml'), 'utf8');
  writeFileSync(
    join(dir, 'Cargo.toml'),
    `[workspace]\n\n${manifest
      .replace('path = "../../joinbud-compute"', `path = ${JSON.stringify(sdk)}`)
      .replaceAll('.workspace = true', ' = "0.0.0"')
      .replace('edition = "0.0.0"', 'edition = "2024"')
      .replace('publish = "0.0.0"', 'publish = false')}`,
  );
  const source = join(dir, 'src/lib.rs');
  writeFileSync(source, edit(readFileSync(source, 'utf8')));
  return dir;
}
