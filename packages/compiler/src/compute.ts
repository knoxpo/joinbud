/** Compute build steps shared by the bundler integrations: bindings, entry crate and cargo. */

import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import type { ComputeInterface, ComputeValueType } from './index.ts';

const run = promisify(execFile);

/** One compute crate of an application: where it is and what it offers. */
export interface ComputeCrate {
  /** Absolute directory of the crate. */
  root: string;
  /** The contract read from its source. */
  found: ComputeInterface;
}

// The wire layout of a value, in the form @joinbud/compute reads: scalars by Rust type name,
// records with their fields inlined in order.
function shape(type: ComputeValueType, found: ComputeInterface): unknown {
  switch (type.kind) {
    case 'bool':
    case 'string':
    case 'bytes':
      return type.kind;
    case 'int':
    case 'bigInt':
    case 'float':
      return type.rust;
    case 'option':
    case 'list':
      return [type.kind, shape(type.of as ComputeValueType, found)];
    default: {
      const record = found.types.find((t) => t.name === type.name);
      if (!record) throw new Error(`Compute type ${type.name} is missing from its interface`);
      if (record.variants?.length)
        return [
          'enum',
          record.variants.map((v) => [v.name, v.fields.map((f) => [f.name, shape(f.type, found)])]),
        ];
      return ['record', record.fields.map((f) => [f.name, shape(f.type, found)])];
    }
  }
}

/**
 * The wire signature of one export: parameter shapes, result shape and error shape.
 * @param item - The export.
 * @param found - The interface it belongs to.
 * @returns The signature in the form `@joinbud/compute` reads.
 */
export function computeSignature(
  item: ComputeInterface['exports'][number],
  found: ComputeInterface,
) {
  return [
    item.params.map((p) => shape(p.type, found)),
    shape(item.result, found),
    item.error && shape(item.error, found),
  ];
}

/**
 * Write what editors read for one compute crate, under `.joinbud/compute`: the TypeScript
 * declarations of its virtual module, and a record of which crate they were generated from.
 * @param root - Application root.
 * @param crate - The crate and its interface.
 */
export async function writeComputeContract(root: string, crate: ComputeCrate) {
  const dir = resolve(root, '.joinbud/compute');
  await mkdir(dir, { recursive: true });
  await writeFile(resolve(dir, `${crate.found.module}.d.ts`), crate.found.declarations);
  await writeFile(
    resolve(dir, `${crate.found.module}.json`),
    `${JSON.stringify({ crate: relative(root, crate.root).split(sep).join('/') })}\n`,
  );
}

/**
 * JavaScript source of the production bindings for one compute crate.
 * @param found - The crate's interface.
 * @param source - A JavaScript expression that loads the compiled module, or undefined when
 * the build has none.
 * @returns Module source with one exported function per eligible Rust function.
 */
export function computeBindings(found: ComputeInterface, source: string | undefined) {
  const lines = ["import { call } from '@joinbud/compute';"];
  // Unused unless a binding below survives, so a build with no live binding drops it too.
  if (source) lines.push(`const source = ${source};`);
  found.exports.forEach((item, index) => {
    // Local names are generated, so no Rust name can collide with `call`, `source` or
    // `options`, or be a word JavaScript reserves.
    const params = item.params.map((_, at) => `a${at}`);
    const signature = JSON.stringify(computeSignature(item, found));
    // A real call, never marked pure. The id literal is also how the build learns that this
    // binding survived tree shaking.
    lines.push(
      `function f${index}(${[...params, 'options'].join(', ')}) {`,
      `  return call(${JSON.stringify(item.id)}, ${signature}, [${params.join(', ')}], options${source ? ', source' : ''});`,
      '}',
      `export { f${index} as ${item.name} };`,
    );
  });
  return `${lines.join('\n')}\n`;
}

/**
 * The export ids of `crates` that are still present in bundled code. Liveness is read from
 * what the bundler kept, not from what the source imports: a binding whose id literal is
 * gone was shaken out, however it was referenced.
 * @param crates - The application's compute crates.
 * @param code - All bundled JavaScript of one build.
 * @returns The surviving exports with the module each belongs to.
 */
export function liveComputeExports(crates: Iterable<ComputeCrate>, code: string) {
  return [...crates].flatMap(({ found }) =>
    found.exports
      // The id as a whole: `m#scale` must not be found inside `m#scale_all`.
      .filter((item) => new RegExp(`${item.id}(?![A-Za-z0-9_])`).test(code))
      .map((item) => ({ id: item.id, module: found.module })),
  );
}

/**
 * Cargo manifest of the generated entry crate. It depends on every compute crate of the
 * application and on the same joinbud-compute they use.
 * @param crates - The application's compute crates.
 * @param kind - `wasm` for a WebAssembly library, `process` for a native executable.
 * @returns Manifest source.
 */
export async function computeEntryManifest(
  crates: readonly ComputeCrate[],
  kind: 'wasm' | 'process' = 'wasm',
) {
  const dependencies: string[] = [];
  let sdk: string | undefined;
  for (const { root, found } of crates) {
    const manifest = await readFile(resolve(root, 'Cargo.toml'), 'utf8');
    // ponytail: reads the one-line `joinbud-compute = ...` form; a `[dependencies.joinbud-compute]`
    // table or `.workspace = true` is refused below. Parse TOML if those are wanted.
    const line = /^joinbud-compute\s*=\s*(.+)$/m.exec(manifest)?.[1];
    if (!line) throw new Error(`${found.module} must depend on joinbud-compute`);
    sdk ??= line.replace(
      /path\s*=\s*"([^"]+)"/,
      (_, path: string) => `path = ${JSON.stringify(resolve(root, path))}`,
    );
    const name = /^name\s*=\s*"([^"]+)"/m.exec(manifest)?.[1];
    dependencies.push(`${name} = { path = ${JSON.stringify(root)} }`);
  }
  return [
    '[workspace]',
    '',
    '[package]',
    'name = "joinbud-compute-entry"',
    'version = "0.0.0"',
    'edition = "2024"',
    '',
    ...(kind === 'wasm' ? ['[lib]', 'crate-type = ["cdylib"]', ''] : []),
    '[dependencies]',
    ...dependencies,
    `joinbud-compute = ${sdk}`,
    '',
    '[profile.release]',
    ...(kind === 'wasm' ? ['opt-level = "s"', 'panic = "abort"'] : []),
    'lto = true',
    'strip = true',
    '',
  ].join('\n');
}

// One cargo build at a time: every build shares a target directory and an artifact name, so
// two at once could read each other's output.
let compiling: Promise<unknown> = Promise.resolve();

async function compileNow(
  dir: string,
  target: string,
  kind: 'wasm' | 'process',
  live?: readonly string[],
) {
  const options = { cwd: dir, maxBuffer: 16 << 20 };
  const wasm = kind === 'wasm';
  try {
    await run(
      'cargo',
      [
        'build',
        '--release',
        ...(wasm ? ['--target', 'wasm32-unknown-unknown'] : []),
        '--target-dir',
        target,
      ],
      options,
    );
  } catch (error) {
    const stderr = String((error as { stderr?: unknown }).stderr ?? error);
    throw new Error(
      `Compiling the compute module failed. It needs cargo${wasm ? ' and the wasm32 target (rustup target add wasm32-unknown-unknown)' : ''}.\n${stderr.slice(-4000)}`,
    );
  }
  const file = wasm
    ? 'wasm32-unknown-unknown/release/joinbud_compute_entry.wasm'
    : `release/joinbud-compute-entry${process.platform === 'win32' ? '.exe' : ''}`;
  const bytes = await readFile(resolve(target, file));
  if (wasm && live) {
    // PRD 14.5 step 8: read what was actually linked, instead of trusting the entry source.
    const linked = WebAssembly.Module.exports(new WebAssembly.Module(bytes))
      .filter((e) => e.kind === 'function' && e.name !== 'jb_alloc' && e.name !== 'jb_free')
      .map((e) => e.name)
      .sort();
    const wanted = [...live].sort();
    if (linked.join('\n') !== wanted.join('\n'))
      throw new Error(
        `The linked compute module exports (${linked.join(', ') || 'none'}) but the application calls (${wanted.join(', ') || 'none'}).`,
      );
  }
  const toolchain = (await run('rustc', ['--version'], options)).stdout.trim();
  return { bytes, toolchain };
}

/**
 * Build the entry crate in `dir` with cargo, after any build already running.
 * @param dir - Directory holding the generated `Cargo.toml` and entry source.
 * @param target - Cargo target directory, shared between builds for caching.
 * @param kind - `wasm` for the WebAssembly module, `process` for the native executable.
 * @param live - Export ids the module must contain, no more and no fewer. Checked against
 * the linked WebAssembly module's own export list; a difference fails the build.
 * @returns The artifact's bytes and the `rustc --version` that built it.
 */
export function compileComputeEntry(
  dir: string,
  target: string,
  kind: 'wasm' | 'process' = 'wasm',
  live?: readonly string[],
) {
  const next = compiling.then(
    () => compileNow(dir, target, kind, live),
    () => compileNow(dir, target, kind, live),
  );
  compiling = next.catch(() => {});
  return next;
}
