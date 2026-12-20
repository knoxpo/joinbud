#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, realpathSync } from 'node:fs';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { buildComputeEntry, createCompilerHost } from '@joinbud/compiler';
import { type NativeRuntime, runtimeMinimums } from '@joinbud/native-compat';
import { protocolVersion } from '@joinbud/native-react';
import { develop } from './dev.ts';
import { formatDiagnostic, type NativeDiagnostic } from './diagnostics.ts';
import {
  type NativeProject,
  type PreparedProject,
  prepareProject,
  projectFiles,
} from './project.ts';

// Editors report real paths, so a symlinked working directory must not change file identity.
const root = realpathSync(process.cwd());
const out = join(root, '.joinbud', 'native');
const host = fileURLToPath(new URL('../host/', import.meta.url));
const toolchain =
  process.platform === 'win32' && process.arch === 'arm64'
    ? '1.100.1-aarch64-pc-windows-msvc'
    : '1.100.1';
// The Intel Node runtime can build on either Mac architecture using the installed Rust toolchain.
const rustTarget =
  process.platform === 'darwin' && process.arch === 'x64' ? 'x86_64-apple-darwin' : undefined;
const cargoTargetArgs = rustTarget ? ['--target', rustTarget] : [];
const cargoDebugDir = rustTarget ? join(rustTarget, 'debug') : 'debug';
const executableSuffix = process.platform === 'win32' ? '.exe' : '';
const hostBinary = `joinbud-native-host${executableSuffix}`;
const calculationName = 'joinbud-calculation';
const calculationBinary = `${calculationName}${executableSuffix}`;
const computeBinary = `compute-server${executableSuffix}`;

function newer(version: string, minimum: string): boolean {
  const [a, b] = [version, minimum].map((v) =>
    v.split('.').map((part) => Number.parseInt(part, 10)),
  );
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
}

/** The runtime binary the worker runs on: `JOINBUD_NATIVE_RUNTIME` when set, this process when it
 * is that runtime, otherwise the first one on the PATH. */
function runtimeBinary(name: NativeRuntime): { path: string; version: string } {
  const own =
    name === 'bun'
      ? process.versions.bun
      : process.versions.bun
        ? undefined
        : process.versions.node;
  const path = process.env.JOINBUD_NATIVE_RUNTIME ?? (own ? process.execPath : name);
  const result = spawnSync(path, ['--version'], { encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    throw new Error(
      `The native worker runs on ${name === 'bun' ? 'Bun' : 'Node.js'}, which was not found. Install ${name} ${runtimeMinimums[name]} or later, or set JOINBUD_NATIVE_RUNTIME.`,
    );
  }
  const version = result.stdout.trim().replace(/^v/, '');
  if (!newer(version, runtimeMinimums[name])) {
    throw new Error(
      `The native worker needs ${name} ${runtimeMinimums[name]} or later; ${path} is ${version}`,
    );
  }
  return { path, version };
}

function command(
  program: string,
  args: readonly string[],
  cwd: string,
  capture = false,
  env = process.env,
): string {
  const result = spawnSync(program, args, {
    cwd,
    env,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${program} exited with ${result.signal ?? result.status}`);
  return result.stdout ?? '';
}

function rustTool(name: string) {
  try {
    return command('rustup', ['which', '--toolchain', toolchain, name], host, true).trim();
  } catch {
    throw new Error(
      `Rust ${toolchain} is required to build the GPUI host. Install it with: rustup toolchain install ${toolchain}`,
    );
  }
}

const generationName = /^build-[a-zA-Z0-9]+$/;
const keptGenerations = 3;

/** Remove old build generations. The newest ones stay, so a window still running one keeps its files. */
async function pruneGenerations() {
  const names = (await readdir(out)).filter((name) => generationName.test(name));
  const dated = await Promise.all(
    names.map(async (name) => ({ name, time: (await stat(join(out, name))).mtimeMs })),
  );
  dated.sort((a, b) => b.time - a.time);
  await Promise.all(
    dated
      .slice(keptGenerations)
      .map(({ name }) => rm(join(out, name), { recursive: true, force: true })),
  );
}

/** Name the window after the application package unless the caller already chose a title. */
async function hostEnvironment(extra: NodeJS.ProcessEnv = {}): Promise<NodeJS.ProcessEnv> {
  const env = { ...process.env, ...extra };
  if (env.JOINBUD_NATIVE_TITLE || env.JOINBUD_NATIVE_WINDOW) return env;
  try {
    const { name } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
    if (typeof name === 'string' && name) env.JOINBUD_NATIVE_TITLE = name;
  } catch {
    // Without a readable package name the host uses its default title.
  }
  return env;
}

function report(diagnostics: NativeDiagnostic[]) {
  for (const item of diagnostics) console.error(formatDiagnostic(item, root));
}

/** Link every compute crate into one native executable that serves calls on its standard
 * input and output. */
async function buildComputeServer(built: PreparedProject['built'], generation: string) {
  const host = createCompilerHost({ binary: process.env.JOINBUD_COMPILER });
  const live = built.compute.flatMap(({ exports }) => exports);
  try {
    const entry = await host.computeEntry(
      built.compute.map(({ root }) => root),
      live,
      host.beginBuild(),
      'process',
    );
    // Built like the web's compute process, with cargo from the PATH.
    const linked = await buildComputeEntry(
      entry,
      join(generation, 'compute'),
      resolve(process.env.JOINBUD_NATIVE_COMPUTE_TARGET_DIR ?? join(out, 'compute-target')),
      'process',
      live,
      { triple: rustTarget },
    );
    await writeFile(join(generation, computeBinary), linked.bytes, { mode: 0o755 });
    await rm(join(generation, 'compute'), { recursive: true, force: true });
    return {
      server: computeBinary,
      crates: built.compute.map(({ root: crate, module }) => ({
        module,
        source: relative(root, crate),
      })),
      exports: live,
      sha256: createHash('sha256').update(linked.bytes).digest('hex'),
      toolchain: linked.toolchain,
      lockSha256: linked.lockSha256,
    };
  } finally {
    host.close();
  }
}

async function buildProject(project: NativeProject, prepared: PreparedProject) {
  const { entry, native } = project;
  const { built, styles } = prepared;
  for (const warning of built.warnings) console.warn(`warning: ${warning}`);
  const runtime = runtimeBinary(project.runtime);
  const rustc = rustTool('rustc');
  const cargo = rustTool('cargo');
  const cargoEnv = { ...process.env, RUSTC: rustc };
  await mkdir(out, { recursive: true });
  const generation = await mkdtemp(join(out, 'build-'));
  const pointer = join(out, `.${basename(generation)}.json`);
  const calculatorTarget = join(generation, 'target');
  const hostTarget = resolve(process.env.JOINBUD_NATIVE_CARGO_TARGET_DIR ?? join(out, 'target'));
  let published = false;
  try {
    await Promise.all([
      writeFile(join(generation, 'worker.cjs'), built.worker),
      writeFile(join(generation, 'styles.json'), JSON.stringify(styles)),
    ]);
    if (built.compiled) {
      await Promise.all([
        writeFile(join(generation, 'generated.rs'), built.compiled.rust),
        writeFile(
          join(generation, 'Cargo.toml'),
          `[package]
name = "${calculationName}"
version = "0.0.0"
edition = "2024"
publish = false

[workspace]

[[bin]]
name = "${calculationName}"
path = "generated.rs"
`,
        ),
      ]);
      command(
        cargo,
        [
          'build',
          '--offline',
          ...cargoTargetArgs,
          '--manifest-path',
          join(generation, 'Cargo.toml'),
          '--target-dir',
          calculatorTarget,
        ],
        host,
        false,
        cargoEnv,
      );
      await copyFile(
        join(calculatorTarget, cargoDebugDir, calculationBinary),
        join(generation, calculationBinary),
        constants.COPYFILE_FICLONE,
      );
      await rm(calculatorTarget, { recursive: true });
    }
    command(
      cargo,
      ['build', '--locked', ...cargoTargetArgs, '--target-dir', hostTarget],
      host,
      false,
      cargoEnv,
    );
    const cargoTree = command(
      cargo,
      ['tree', '--locked', ...cargoTargetArgs, '--edges', 'normal,build'],
      host,
      true,
      cargoEnv,
    );
    await Promise.all([
      copyFile(
        join(hostTarget, cargoDebugDir, hostBinary),
        join(generation, hostBinary),
        constants.COPYFILE_FICLONE,
      ),
      writeFile(join(generation, 'cargo-tree.txt'), cargoTree),
    ]);
    const compute = built.compute.length ? await buildComputeServer(built, generation) : undefined;
    const manifest = {
      profile: native || compute ? 'hybrid' : 'compatibility',
      protocol: protocolVersion,
      generation: basename(generation),
      entry: relative(root, entry),
      platform: `${process.platform}-${process.arch}`,
      renderer: { name: 'gpui', version: '0.3.0', styles: 'styles.json' },
      runtime: { name: project.runtime, version: runtime.version },
      rustc: command(rustc, ['--version'], host, true).trim(),
      javascript: {
        entries: built.javascriptEntries,
        packages: built.javascriptPackages,
        externalImports: built.externalImports,
        compatibility: built.compatibility,
        worker: 'worker.cjs',
      },
      rust: {
        host: hostBinary,
        dependencyGraph: 'cargo-tree.txt',
        ...(native &&
          built.compiled && {
            export: built.compiled.name,
            source: relative(root, native),
            generated: 'generated.rs',
            sourceMap: built.compiled.sourceMap,
            calculator: calculationBinary,
          }),
        ...(compute && { compute }),
      },
    };
    await writeFile(join(generation, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    await writeFile(pointer, `${JSON.stringify({ generation: manifest.generation })}\n`);
    await rename(pointer, join(out, 'current.json'));
    published = true;
    await pruneGenerations();
    console.log(
      `GPUI ${manifest.profile} build: ${relative(root, join(generation, 'manifest.json'))}`,
    );
    return { generation, prepared };
  } finally {
    if (!published) {
      await Promise.all([
        rm(generation, { recursive: true, force: true }),
        rm(pointer, { force: true }),
      ]);
    }
  }
}

async function hostArguments(generation: string, liveStyles?: string) {
  const manifest = JSON.parse(await readFile(join(generation, 'manifest.json'), 'utf8')) as {
    renderer: { styles?: string };
    runtime: { name: NativeRuntime };
    rust: { calculator?: string };
  };
  const stylePath =
    liveStyles ?? (manifest.renderer.styles && join(generation, manifest.renderer.styles));
  return [
    runtimeBinary(manifest.runtime.name).path,
    join(generation, 'worker.cjs'),
    manifest.rust.calculator ? join(generation, calculationBinary) : '',
    ...(stylePath ? [stylePath] : []),
  ];
}

async function run() {
  const { generation } = JSON.parse(await readFile(join(out, 'current.json'), 'utf8'));
  if (typeof generation !== 'string' || !generationName.test(generation)) {
    throw new Error('Invalid native build pointer');
  }
  const dir = join(out, generation);
  command(join(dir, hostBinary), await hostArguments(dir), root, false, await hostEnvironment());
}

const usage =
  'Usage: joinbud-native <build|analyze|dev|lsp> <entry> [--native-module <module.ts>] | joinbud-native run';

async function main(args: string[]) {
  const [verb, ...rest] = args;
  if (verb === 'run' && rest.length === 0) {
    await run();
    return;
  }
  if (!verb || !['build', 'analyze', 'dev', 'lsp'].includes(verb)) throw new Error(usage);
  const { positionals, values } = parseArgs({
    args: rest,
    options: {
      'native-module': { type: 'string' },
      // Deprecated spelling of --native-module, accepted for one release.
      native: { type: 'string' },
      json: { type: 'boolean' },
    },
    allowPositionals: true,
  });
  if (positionals.length !== 1 || (values.json && verb !== 'analyze')) throw new Error(usage);
  if (values.native !== undefined && values['native-module'] !== undefined)
    throw new Error('Pass --native-module once; --native is its old name');
  if (values.native !== undefined && verb !== 'lsp')
    console.error('--native is deprecated; use --native-module');
  const project = projectFiles(root, positionals[0], values['native-module'] ?? values.native);

  if (verb === 'lsp') {
    const { runLanguageServer } = await import('./lsp.ts');
    try {
      process.exitCode = await runLanguageServer({
        analyze: async (overlays) => {
          const prepared = await prepareProject(project, overlays);
          return [...prepared.diagnostics, ...('warnings' in prepared ? prepared.warnings : [])];
        },
      });
    } finally {
      process.stdin.destroy();
    }
    return;
  }

  const prepared = await prepareProject(project);
  const warnings = prepared.built ? prepared.warnings : [];
  if (verb === 'analyze' && values.json) {
    console.log(JSON.stringify([...prepared.diagnostics, ...warnings], null, 2));
  } else {
    report(prepared.built ? warnings : prepared.diagnostics);
  }
  if (!prepared.built) {
    process.exitCode = 1;
    return;
  }
  if (verb === 'analyze') {
    if (!values.json) console.log('Native analysis passed');
    return;
  }
  const target = `${process.platform}/${process.arch}`;
  if (
    ![
      'darwin/arm64',
      'darwin/x64',
      'linux/x64',
      'linux/arm64',
      'win32/x64',
      'win32/arm64',
    ].includes(target)
  ) {
    throw new Error(
      'JoinBud Native desktop builds target macOS x64/arm64, Linux x64/arm64 (X11), and Windows x64/arm64',
    );
  }
  const initial = await buildProject(project, prepared);
  if (verb === 'dev') {
    process.exitCode = await develop({
      project,
      out,
      initial,
      prepare: prepareProject,
      build: buildProject,
      report,
      launch: async (generation, liveStyles) =>
        spawn(join(generation, hostBinary), await hostArguments(generation, liveStyles), {
          cwd: root,
          stdio: 'inherit',
          env: await hostEnvironment({ JOINBUD_NATIVE_WATCH_STYLES: '1' }),
        }),
    });
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
