/** Compute build steps shared by the bundler integrations: bindings, entry crate and cargo. */

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import type { ComputeField, ComputeInterface, ComputeValueType } from './index.ts';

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
    case 'buffer':
      return ['buffer', type.rust];
    default: {
      const record = found.types.find((t) => t.name === type.name);
      if (!record) throw new Error(`Compute type ${type.name} is missing from its interface`);
      if (record.variants?.length)
        return [
          'enum',
          record.variants.map((v) => [v.name, v.fields.map((f) => [f.name, field(f, found)])]),
        ];
      return ['record', record.fields.map((f) => [f.name, field(f, found)])];
    }
  }
}

// A parameter or field: its shape, wrapped in its length limit when it has one.
function field(item: ComputeField, found: ComputeInterface): unknown {
  const inner = shape(item.type, found);
  return item.max === undefined ? inner : ['max', item.max, inner];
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
    item.params.map((p) => field(p, found)),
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
  const lines = ["import { call, callSync, loadCompute } from '@joinbud/compute';"];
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
      // The same call without a promise, for a module already loaded with `ready`.
      `function s${index}(${params.join(', ')}) {`,
      `  return callSync(${JSON.stringify(item.id)}, ${signature}, [${params.join(', ')}]${source ? ', source' : ''});`,
      '}',
      `export { s${index} as ${item.name}Sync };`,
    );
  });
  lines.push(
    `function ready() { return loadCompute(${source ? 'source' : ''}); }`,
    'export { ready };',
  );
  return `${lines.join('\n')}\n`;
}

/**
 * JavaScript source of the development bindings for one compute crate. They are stable
 * proxies: they register this generation with the runtime and call through it by name, so a
 * function imported before an edit reaches the newest module. The module accepts its own hot
 * update, so replacing it does not reload the page.
 * @param found - The crate's interface.
 * @param generation - Increases with each successful rebuild.
 * @param source - A JavaScript expression that loads this generation's compiled module.
 * @returns Module source with one exported function per eligible Rust function.
 */
export function computeDevBindings(found: ComputeInterface, generation: number, source: string) {
  const name = JSON.stringify(found.module);
  const signatures = Object.fromEntries(
    found.exports.map((e) => [e.id, computeSignature(e, found)]),
  );
  const lines = [
    "import { invoke, invokeSync, loadRegistered, registerCompute } from '@joinbud/compute';",
    `registerCompute(${name}, ${generation}, ${source}, ${JSON.stringify(signatures)});`,
  ];
  found.exports.forEach((item, index) => {
    const params = item.params.map((_, at) => `a${at}`);
    lines.push(
      `function f${index}(${[...params, 'options'].join(', ')}) {`,
      `  return invoke(${name}, ${JSON.stringify(item.id)}, [${params.join(', ')}], options);`,
      '}',
      `export { f${index} as ${item.name} };`,
      `function s${index}(${params.join(', ')}) {`,
      `  return invokeSync(${name}, ${JSON.stringify(item.id)}, [${params.join(', ')}]);`,
      '}',
      `export { s${index} as ${item.name}Sync };`,
    );
  });
  lines.push(
    `function ready() { return loadRegistered(${name}); }`,
    'export { ready };',
    'if (import.meta.hot) import.meta.hot.accept();',
  );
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
      // The id as a whole: `m#scale` must not be found inside `m#scale_all`, `am#scale` or
      // `m#scale::inner`.
      .filter((item) => new RegExp(`(?<![A-Za-z0-9_])${item.id}(?![A-Za-z0-9_:])`).test(code))
      .map((item) => ({ id: item.id, module: found.module })),
  );
}

/** How the entry crate is compiled, beyond which exports it holds. */
export interface ComputeCompileOptions {
  /**
   * Run Binaryen's `wasm-opt -Os` on the WebAssembly module after linking: `true` finds
   * `wasm-opt` on the PATH, a string is the path of the executable. Off by default, so a build
   * does not depend on a tool the machine may not have; when asked for and missing, the build
   * fails.
   */
  optimize?: boolean | string;
  /**
   * Native executable only: the Rust target triple to build for, such as
   * `x86_64-unknown-linux-gnu`. The target and a linker for it must be installed. Without it
   * the executable is built for the machine that runs the build.
   */
  triple?: string;
}

/** A compiled entry crate. */
export interface ComputeArtifact {
  /** The WebAssembly module or the native executable. */
  bytes: Buffer;
  /** `rustc --version` of the compiler that built it. */
  toolchain: string;
  /** `wasm-opt --version`, when the module was optimized. */
  optimizer?: string;
  /** SHA-256 of the entry crate's `Cargo.lock`: every dependency version that was linked. */
  lockSha256: string;
}

// One cargo build at a time: every build shares a target directory and an artifact name, so
// two at once could read each other's output.
let compiling: Promise<unknown> = Promise.resolve();

async function compileNow(
  dir: string,
  target: string,
  kind: 'wasm' | 'process',
  live: readonly string[] | undefined,
  { optimize, triple }: ComputeCompileOptions,
): Promise<ComputeArtifact> {
  const options = { cwd: dir, maxBuffer: 16 << 20 };
  const wasm = kind === 'wasm';
  const built = wasm ? 'wasm32-unknown-unknown' : triple;
  try {
    await run(
      'cargo',
      ['build', '--release', ...(built ? ['--target', built] : []), '--target-dir', target],
      options,
    );
  } catch (error) {
    const stderr = String((error as { stderr?: unknown }).stderr ?? error);
    throw new Error(
      `Compiling the compute module failed. It needs cargo${built ? ` and the ${built} target (rustup target add ${built})` : ''}.\n${stderr.slice(-4000)}`,
    );
  }
  const windows = triple ? triple.includes('windows') : process.platform === 'win32';
  const file = resolve(
    target,
    built ?? '',
    wasm
      ? 'release/joinbud_compute_entry.wasm'
      : `release/joinbud-compute-entry${windows ? '.exe' : ''}`,
  );
  let optimizer: string | undefined;
  let linked = file;
  if (wasm && optimize) {
    const tool = optimize === true ? 'wasm-opt' : optimize;
    try {
      optimizer = (await run(tool, ['--version'], options)).stdout.trim();
      // Beside cargo's output, never over it: cargo would hand the optimized file back to a
      // later build that did not ask for it.
      // Rust's wasm32 baseline uses these; Binaryen rejects the module unless told.
      const features = ['bulk-memory', 'nontrapping-float-to-int', 'sign-ext', 'mutable-globals'];
      await run(
        tool,
        [
          '-Os',
          '--strip-debug',
          file,
          '-o',
          `${file}.opt`,
          ...features.map((f) => `--enable-${f}`),
        ],
        options,
      );
      linked = `${file}.opt`;
    } catch (error) {
      throw new Error(
        `Optimizing the compute module with ${tool} failed. Install Binaryen or drop the optimize option.\n${String((error as { stderr?: unknown }).stderr ?? error).slice(-4000)}`,
      );
    }
  }
  const bytes = await readFile(linked);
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
  const lock = await readFile(resolve(dir, 'Cargo.lock'));
  return {
    bytes,
    toolchain,
    ...(optimizer && { optimizer }),
    lockSha256: createHash('sha256').update(lock).digest('hex'),
  };
}

/**
 * Build the entry crate in `dir` with cargo, after any build already running.
 * @param dir - Directory holding the generated `Cargo.toml` and entry source.
 * @param target - Cargo target directory, shared between builds for caching.
 * @param kind - `wasm` for the WebAssembly module, `process` for the native executable.
 * @param live - Export ids the module must contain, no more and no fewer. Checked against
 * the linked WebAssembly module's own export list; a difference fails the build.
 * @param options - Optimizer and cross-compilation target.
 * @returns The artifact with the toolchain and lockfile that produced it.
 */
export function compileComputeEntry(
  dir: string,
  target: string,
  kind: 'wasm' | 'process' = 'wasm',
  live?: readonly string[],
  options: ComputeCompileOptions = {},
): Promise<ComputeArtifact> {
  const next = compiling.then(
    () => compileNow(dir, target, kind, live, options),
    () => compileNow(dir, target, kind, live, options),
  );
  compiling = next.catch(() => {});
  return next;
}

/**
 * Write the entry crate the native compiler generated and compile it: the whole of linking
 * one compute artifact.
 * @param entry - Result of the compiler host's `computeEntry`.
 * @param dir - Directory to write the entry crate into.
 * @param target - Cargo target directory.
 * @param kind - `wasm` or `process`, the same kind the entry was generated for.
 * @param live - Export ids the module must contain.
 * @param options - Optimizer and cross-compilation target.
 * @returns The artifact, and `configSha256`: a hash of everything besides the sources and the
 * live set that decides the output (profile, dependency specification, target, optimizer).
 */
export async function buildComputeEntry(
  entry: { source: string; manifest: string },
  dir: string,
  target: string,
  kind: 'wasm' | 'process' = 'wasm',
  live?: readonly string[],
  options: ComputeCompileOptions = {},
) {
  await mkdir(resolve(dir, 'src'), { recursive: true });
  await writeFile(resolve(dir, 'Cargo.toml'), entry.manifest);
  await writeFile(resolve(dir, kind === 'wasm' ? 'src/lib.rs' : 'src/main.rs'), entry.source);
  const artifact = await compileComputeEntry(dir, target, kind, live, options);
  const configSha256 = createHash('sha256')
    .update(
      JSON.stringify([
        kind,
        options.triple ?? '',
        artifact.optimizer ?? '',
        // Where the crates are on this machine is not configuration.
        entry.manifest.replace(/path = "[^"]*"/g, 'path'),
      ]),
    )
    .digest('hex');
  return { ...artifact, configSha256 };
}
