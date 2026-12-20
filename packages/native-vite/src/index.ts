import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Plugin, resolveConfig } from 'vite';

const pluginName = 'joinbud:native-desktop';

/** Explicit JoinBud Native entry paths, relative to Vite's project root. */
export interface NativeDesktopOptions {
  /** A module with the default React component for the GPUI window. */
  entry: string;
  /** An optional TypeScript implementation module compiled to Rust by the native CLI. */
  native?: string;
}

/** The native CLI operations available through the Vite project. */
export type NativeViteCommand = 'analyze' | 'build' | 'dev' | 'run';

/** Vite configuration selection and options for a native command. */
export interface NativeViteOptions {
  /** Alternate Vite config file. Defaults to Vite's usual config discovery. */
  configFile?: string;
  /** Vite mode used while loading the configuration. Defaults to `native`. */
  mode?: string;
  /** Emit native analyzer diagnostics as JSON. Only applies to `analyze`. */
  json?: boolean;
}

/**
 * Register an opt-in desktop entry without modifying the Vite web build. The plugin only carries
 * its options for {@link runNativeDesktop} to read.
 * @param options - Entry paths of the native application.
 * @returns A Vite plugin named `joinbud:native-desktop`.
 * @throws Error when `entry` is blank.
 */
export function nativeDesktop(
  options: NativeDesktopOptions,
): Plugin<Readonly<NativeDesktopOptions>> {
  if (!options.entry.trim()) throw new Error('nativeDesktop requires a desktop entry.');
  return {
    name: pluginName,
    api: Object.freeze({ ...options }),
  };
}

async function nativeCli() {
  const path = fileURLToPath(import.meta.resolve('@joinbud/native/package.json'));
  const manifest = JSON.parse(await readFile(path, 'utf8')) as {
    bin?: Record<string, unknown>;
  };
  const bin = manifest.bin?.['joinbud-native'];
  if (typeof bin !== 'string' || !bin) throw new Error('@joinbud/native does not declare its CLI.');
  return resolve(dirname(path), bin);
}

/**
 * Run the installed JoinBud Native CLI with the explicit entry and resolved Vite project root.
 * It loads the Vite configuration, requires exactly one {@link nativeDesktop} plugin and starts
 * the CLI of `@joinbud/native` as a child process that shares this terminal.
 * @param command - Native CLI operation to run.
 * @param options - Vite configuration selection and analyzer output format.
 * @returns The exit code of the CLI.
 * @throws Error when `json` is set for a command other than `analyze`, or when the configuration
 * does not contain exactly one `nativeDesktop` plugin.
 */
export async function runNativeDesktop(
  command: NativeViteCommand,
  options: NativeViteOptions = {},
): Promise<number> {
  if (options.json && command !== 'analyze') {
    throw new Error('--json is only available for native analysis.');
  }
  const config = await resolveConfig(
    {
      configFile: options.configFile,
      mode: options.mode,
      ...(options.json && { logLevel: 'silent' }),
    },
    command === 'dev' ? 'serve' : 'build',
    'native',
  );
  const adapters = config.plugins.filter((plugin) => plugin.name === pluginName);
  const desktop = adapters[0]?.api as Readonly<NativeDesktopOptions> | undefined;
  if (adapters.length !== 1 || !desktop?.entry) {
    throw new Error('Add one nativeDesktop({ entry }) to the Vite configuration.');
  }

  const args = [await nativeCli(), command];
  if (command !== 'run') {
    args.push(desktop.entry);
    if (desktop.native) args.push('--native-module', desktop.native);
    if (options.json) args.push('--json');
  }

  const child = spawn(process.versions.bun ? 'node' : process.execPath, args, {
    cwd: config.root,
    stdio: 'inherit',
  });
  return await new Promise<number>((resolve, reject) => {
    const interrupt = () => child.kill('SIGINT');
    const terminate = () => child.kill('SIGTERM');
    process.once('SIGINT', interrupt);
    process.once('SIGTERM', terminate);
    child.once('error', reject);
    child.once('close', (code, signal) => {
      process.removeListener('SIGINT', interrupt);
      process.removeListener('SIGTERM', terminate);
      resolve(code ?? (signal === 'SIGINT' ? 130 : signal === 'SIGTERM' ? 143 : 1));
    });
  });
}
