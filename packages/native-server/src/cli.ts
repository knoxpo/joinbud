#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';

const protocol = 1;
const root = process.cwd();
const out = join(root, '.joinbud', 'native-server');
const host = fileURLToPath(new URL('../host/', import.meta.url));
const worker = fileURLToPath(new URL('./worker.js', import.meta.url));
const binary = process.platform === 'win32' ? 'joinbud-native-server.exe' : 'joinbud-native-server';
const toolchain = '1.100.1';

function command(program: string, args: string[], capture = false, env = process.env) {
  const result = spawnSync(program, args, {
    cwd: host,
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
  return command('rustup', ['which', '--toolchain', toolchain, name], true).trim();
}

interface Manifest {
  protocol: number;
  platform: string;
  runtime: { name: 'node'; version: string };
  rustc: string;
  entry: string;
  server: string;
  worker: string;
  dependencyGraph: string;
  generation: string;
  inputs: string[];
  integrity: { server: string; worker: string };
}

async function checksum(path: string) {
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
}

async function buildApplication(source: string) {
  const entry = resolve(root, source);
  await mkdir(out, { recursive: true });
  const generation = await mkdtemp(join(out, 'build-'));
  const pointer = join(out, `.${basename(generation)}.json`);
  let published = false;
  try {
    const bundle = await build({
      absWorkingDir: root,
      stdin: {
        contents: `import { configureLogs, run } from ${JSON.stringify(worker)};
configureLogs();
import(${JSON.stringify(entry)}).then(({ default: registry }) => run(registry)).catch(() => {
  console.error("The native handler worker could not start or complete its protocol");
  process.exit(1);
});`,
        loader: 'ts',
        resolveDir: root,
        sourcefile: 'joinbud-native-server-entry.ts',
      },
      outfile: join(generation, 'worker.cjs'),
      bundle: true,
      metafile: true,
      platform: 'node',
      target: 'node24',
      format: 'cjs',
      logLevel: 'silent',
    });

    const cargo = rustTool('cargo');
    const rustc = rustTool('rustc');
    const cargoTarget = resolve(
      process.env.JOINBUD_NATIVE_SERVER_CARGO_TARGET_DIR ?? join(out, 'target'),
    );
    const env = { ...process.env, RUSTC: rustc };
    command(cargo, ['build', '--locked', '--release', '--target-dir', cargoTarget], false, env);
    const dependencyGraph = command(
      cargo,
      ['tree', '--locked', '--edges', 'normal,build'],
      true,
      env,
    );
    await copyFile(
      join(cargoTarget, 'release', binary),
      join(generation, binary),
      constants.COPYFILE_FICLONE,
    );
    await chmod(join(generation, binary), 0o755);
    await writeFile(join(generation, 'cargo-tree.txt'), dependencyGraph);

    const manifest: Manifest = {
      protocol,
      platform: `${process.platform}-${process.arch}`,
      runtime: { name: 'node', version: process.versions.node },
      rustc: command(rustc, ['--version'], true).trim(),
      entry: relative(root, entry),
      server: binary,
      worker: 'worker.cjs',
      dependencyGraph: 'cargo-tree.txt',
      generation: basename(generation),
      inputs: Object.keys(bundle.metafile.inputs).sort(),
      integrity: {
        server: await checksum(join(generation, binary)),
        worker: await checksum(join(generation, 'worker.cjs')),
      },
    };
    await writeFile(join(generation, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    await writeFile(pointer, `${JSON.stringify({ generation: manifest.generation })}\n`);
    await rename(pointer, join(out, 'current.json'));
    published = true;
    console.log(`Axum build: ${relative(root, join(generation, 'manifest.json'))}`);
  } finally {
    if (!published) {
      await Promise.all([
        rm(generation, { recursive: true, force: true }),
        rm(pointer, { force: true }),
      ]);
    }
  }
}

async function runApplication(listen: string, timeout: string) {
  if (!/^\d+$/.test(timeout) || Number(timeout) < 1 || Number(timeout) > 120_000) {
    throw new Error('Deadline must be between 1 and 120000 milliseconds');
  }
  if (process.versions.bun) throw new Error('Use Node.js to run the native server CLI');
  const { generation } = JSON.parse(await readFile(join(out, 'current.json'), 'utf8'));
  if (typeof generation !== 'string' || !/^build-[a-zA-Z0-9]+$/.test(generation)) {
    throw new Error('Invalid native server build generation');
  }
  const target = join(out, generation);
  const manifest: Manifest = JSON.parse(await readFile(join(target, 'manifest.json'), 'utf8'));
  if (
    manifest.protocol !== protocol ||
    manifest.platform !== `${process.platform}-${process.arch}` ||
    manifest.server !== binary ||
    manifest.worker !== 'worker.cjs' ||
    manifest.generation !== generation
  ) {
    throw new Error('Invalid native server build manifest');
  }
  const targetServer = join(target, manifest.server);
  const targetWorker = join(target, manifest.worker);
  const [serverHash, workerHash] = await Promise.all([
    checksum(targetServer),
    checksum(targetWorker),
  ]);
  if (serverHash !== manifest.integrity?.server || workerHash !== manifest.integrity?.worker) {
    throw new Error('Native server build integrity check failed');
  }
  const server = spawn(targetServer, [process.execPath, targetWorker, listen, timeout], {
    cwd: root,
    stdio: 'inherit',
  });
  const interrupt = () => server.kill('SIGINT');
  const terminate = () => server.kill('SIGTERM');
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', terminate);
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.once('exit', (code, signal) => {
        if (code === 0) resolve();
        else reject(new Error(`Native server exited with ${signal ?? code}`));
      });
    });
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  }
}

async function main() {
  const [verb, ...args] = process.argv.slice(2);
  if (verb === 'build' && args.length === 1 && !args[0].startsWith('-')) {
    await buildApplication(args[0]);
    return;
  }
  if (verb === 'run') {
    const { values } = parseArgs({
      args,
      options: { listen: { type: 'string' }, 'timeout-ms': { type: 'string' } },
    });
    await runApplication(values.listen ?? '127.0.0.1:3000', values['timeout-ms'] ?? '10000');
    return;
  }
  throw new Error(
    'Usage: joinbud-native-server build <entry> | run [--listen address:port] [--timeout-ms ms]',
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Native server failed');
  process.exitCode = 1;
});
