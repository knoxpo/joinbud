/**
 * Type checks a project that uses `@decorator` functions with the project's own `tsc`, which
 * rejects that syntax (TS1206). Works with any `tsc` that has `--showConfig` and
 * `--listFilesOnly`, including TS 7 (tsgo), which has no JavaScript API to hook into.
 *
 * The program is mirrored under `node_modules/.cache/joinbud-decorators/typecheck`: decorated
 * files are written in check mode (the function as written plus a call that checks its
 * decorators), other project files are hard-linked and files outside the project are symlinked, so relative imports, `paths` and
 * `rootDir` keep their meaning. Diagnostics are mapped back to the authored files.
 */
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { formatDiagnostics, type LowerResult, lower } from './lower.ts';

/** What {@link typecheck} checks and with which `tsc`. */
export interface TypecheckOptions {
  /** The tsconfig to check. Defaults to `tsconfig.json` in `cwd`. */
  project?: string;
  /** Working directory; diagnostics are printed relative to it. Defaults to `process.cwd()`. */
  cwd?: string;
  /** Path of the `tsc` executable. Defaults to the `typescript` the project resolves. */
  tsc?: string;
}

/** The outcome of {@link typecheck}. */
export interface TypecheckResult {
  /** The `tsc` exit code, or 1 for a `JB-DEC` problem. */
  exitCode: number;
  /** Diagnostics in `file(line,col): error TSxxxx: message` form, pointing at authored files. */
  output: string;
}

/**
 * Type-checks a project with decorated functions using its own `tsc`.
 * @param options - The tsconfig, working directory and `tsc` to use.
 * @returns The exit code and the diagnostics, mapped to the authored files.
 */
export function typecheck(options: TypecheckOptions = {}): TypecheckResult {
  const cwd = resolve(options.cwd ?? process.cwd());
  const project = resolve(cwd, options.project ?? 'tsconfig.json');
  const configDir = dirname(project);
  const tsc = options.tsc ?? resolveTsc(configDir);
  const run = (args: string[], at = cwd) => {
    const r = spawnSync(process.execPath, [tsc, ...args], { cwd: at, encoding: 'utf8' });
    if (r.error) throw r.error;
    return r;
  };

  const shown = run(['-p', project, '--showConfig']);
  if (shown.status !== 0)
    return { exitCode: shown.status ?? 1, output: shown.stdout + shown.stderr };
  const config = JSON.parse(shown.stdout) as Record<string, unknown> & {
    compilerOptions?: Record<string, unknown>;
  };
  const listed = run(['-p', project, '--listFilesOnly']).stdout.split(/\r?\n/).filter(Boolean);
  const files = listed
    .map((f) => resolve(cwd, f))
    .filter((f) => !f.split(sep).includes('node_modules'));
  if (!files.length) return { exitCode: 0, output: '' };

  const root = commonDir([configDir, ...files]);
  const mirror = join(root, 'node_modules', '.cache', 'joinbud-decorators', 'typecheck');
  rmSync(mirror, { recursive: true, force: true });

  const lowered = new Map<string, LowerResult>();
  const problems: string[] = [];
  const linkedModules = new Set<string>();
  for (const file of files) {
    const target = join(mirror, relative(root, file));
    mkdirSync(dirname(target), { recursive: true });
    linkNodeModules(dirname(file), root, mirror, linkedModules);
    const text = /\.[cm]?[tj]sx?$/.test(file) ? readFileSync(file, 'utf8') : '';
    const out = text ? lower(file, text, { mode: 'check' }) : null;
    if (out?.diagnostics.length)
      problems.push(formatDiagnostics(relative(cwd, file), out.diagnostics));
    if (out) {
      lowered.set(target, out);
      writeFileSync(target, out.code);
    } else if (!file.startsWith(configDir + sep)) {
      // Outside the project, such as a workspace package's declarations that are also resolved
      // through node_modules: a symlink, which tsc resolves to the real file, so it is loaded
      // once. A second copy would make declaration-identity types stop matching.
      symlinkSync(file, target);
    } else {
      try {
        linkSync(file, target);
      } catch {
        copyFileSync(file, target); // Another device: hard links cannot cross it.
      }
    }
  }

  // --showConfig flattens `extends` and keeps paths relative to the config's directory, which the
  // mirror reproduces; the program becomes the exact listed files.
  const generated = {
    ...config,
    compilerOptions: {
      ...config.compilerOptions,
      noEmit: true,
      composite: false,
      incremental: false,
      tsBuildInfoFile: undefined,
    },
    files: files.map((f) => relative(configDir, f).split(sep).join('/')),
    include: undefined,
    exclude: undefined,
    references: undefined,
  };
  const mirrorConfig = join(mirror, relative(root, configDir), 'tsconfig.joinbud-decorators.json');
  mkdirSync(dirname(mirrorConfig), { recursive: true });
  writeFileSync(mirrorConfig, JSON.stringify(generated, null, 2));

  const checked = run(['-p', mirrorConfig, '--pretty', 'false']);
  const mapped = (checked.stdout + checked.stderr)
    .split(/\r?\n/)
    .map((line) => mapLine(line, cwd, root, mirror, lowered))
    .filter(Boolean);
  const output = [...problems, ...mapped].join('\n');
  return { exitCode: problems.length ? 1 : (checked.status ?? 1), output };
}

function resolveTsc(from: string): string {
  const require = createRequire(join(from, 'package.json'));
  const pkg = require.resolve('typescript/package.json');
  const manifest = JSON.parse(readFileSync(pkg, 'utf8')) as { bin: { tsc: string } };
  // The bin must stay inside the typescript package, not point elsewhere on disk.
  const dir = dirname(pkg);
  const tsc = resolve(dir, manifest.bin.tsc);
  if (!tsc.startsWith(dir + sep)) throw new Error(`typescript's tsc bin points outside ${dir}`);
  return tsc;
}

function commonDir(paths: string[]): string {
  let common = (paths[0] as string).split(sep);
  for (const p of paths.slice(1)) {
    const parts = dirname(p).split(sep);
    let i = 0;
    while (i < common.length && common[i] === parts[i]) i++;
    common = common.slice(0, i);
  }
  return common.join(sep) || sep;
}

/** Each package's own `node_modules` (workspaces, isolated installs) must resolve from the mirror. */
function linkNodeModules(dir: string, root: string, mirror: string, done: Set<string>) {
  for (let d = dir; d.length > root.length && d.startsWith(root); d = dirname(d)) {
    if (done.has(d)) return;
    done.add(d);
    const modules = join(d, 'node_modules');
    if (!existsSync(modules)) continue;
    const at = join(mirror, relative(root, d), 'node_modules');
    mkdirSync(dirname(at), { recursive: true });
    symlinkSync(modules, at, 'junction');
  }
}

const diagnostic = /^(.+?)\((\d+),(\d+)\)(: .*)$/;

function mapLine(
  line: string,
  cwd: string,
  root: string,
  mirror: string,
  lowered: Map<string, LowerResult>,
): string {
  const m = diagnostic.exec(line);
  if (!m) return line;
  const [, file, l, c, rest] = m as unknown as [string, string, string, string, string];
  const at = isAbsolute(file) ? file : resolve(cwd, file);
  if (!at.startsWith(mirror + sep)) return line;
  const original = join(root, relative(mirror, at));
  let pos = { line: Number(l), column: Number(c) };
  const out = lowered.get(at);
  if (out) pos = trace(out.map.mappings, pos.line - 1, pos.column - 1) ?? pos;
  return `${relative(cwd, original)}(${pos.line},${pos.column})${rest}`;
}

const base64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * Maps a 0-based generated position to a 1-based source position through a v3 `mappings`.
 * @param mappings - The source map's `mappings` string.
 * @param line - Generated line, 0-based.
 * @param column - Generated column, 0-based.
 * @returns The 1-based source position, or `undefined` when nothing maps there.
 */
export function trace(mappings: string, line: number, column: number) {
  const fields = [0, 0, 0, 0]; // generated column, source, source line, source column
  let best: { line: number; column: number } | undefined;
  const lines = mappings.split(';');
  for (let i = 0; i <= line && i < lines.length; i++) {
    fields[0] = 0;
    for (const segment of (lines[i] as string).split(',')) {
      if (!segment) continue;
      let field = 0;
      let value = 0;
      let shift = 0;
      for (const ch of segment) {
        const digit = base64.indexOf(ch);
        value += (digit & 31) << shift;
        if (digit & 32) {
          shift += 5;
          continue;
        }
        fields[field] = (fields[field] as number) + (value & 1 ? -(value >>> 1) : value >>> 1);
        field++;
        value = 0;
        shift = 0;
      }
      if (i === line && field >= 4 && (fields[0] as number) <= column)
        best = {
          line: (fields[2] as number) + 1,
          column: (fields[3] as number) + 1 + (column - (fields[0] as number)),
        };
    }
  }
  return best;
}
