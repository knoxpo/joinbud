/**
 * Install, rebuild, inspect and remove a live development install of Joinbud.
 *
 *   bun run dev:install [--release] [--shell zsh|bash] [--vscode] [--zed] [--skip-build]
 *   bun run dev:build   [--release] [--native] [--packages]
 *   bun run dev:watch   [--release]
 *   bun run dev:status
 *   bun run dev:uninstall
 *
 * The install writes small shell shims to `$JOINBUD_DEV_HOME/bin` (default `~/.joinbud-dev/bin`).
 * Each shim executes the binary in this checkout's `target/` directory, so a rebuild is picked up
 * immediately by the shell, `joinbud create --link` applications and both editor extensions.
 */
import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { nativeEnvironment } from './native-env';

const root = resolve(import.meta.dir, '..');
const home = process.env.JOINBUD_DEV_HOME ?? join(homedir(), '.joinbud-dev');
const bin = join(home, 'bin');
const envFile = join(home, 'env.sh');
const stateFile = join(home, 'install.json');
const begin = '# >>> joinbud dev >>>';
const end = '# <<< joinbud dev <<<';
const args = process.argv.slice(3);
const flag = (name: string) => args.includes(name);
const option = (name: string) => {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
};
const suffix = process.platform === 'win32' ? '.exe' : '';
const packages = readdirSync(join(root, 'packages')).filter((name) =>
  existsSync(join(root, 'packages', name, 'package.json')),
);

interface State {
  root: string;
  profile: 'debug' | 'release';
  shell?: string;
  rc?: string;
}

function readState(): State | undefined {
  return existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : undefined;
}
function quote(value: string) {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}
function run(cmd: string[], cwd = root, env: Record<string, string | undefined> = process.env) {
  const result = Bun.spawnSync(cmd, { cwd, env, stdout: 'inherit', stderr: 'inherit' });
  assert.equal(result.exitCode, 0, `${cmd.join(' ')} failed`);
}
function capture(cmd: string[], env: Record<string, string | undefined> = process.env) {
  const result = Bun.spawnSync(cmd, { cwd: root, env, stdout: 'pipe', stderr: 'pipe' });
  return result.exitCode === 0 ? result.stdout.toString().trim() : undefined;
}
function target(profile: State['profile'], name: string) {
  return join(root, 'target', profile, name + suffix);
}

/** Build the native workspace and/or the JS packages. */
function build(profile: State['profile'], parts = { native: true, packages: true }) {
  if (parts.native)
    run(
      [
        'cargo',
        'build',
        '--workspace',
        '--locked',
        ...(profile === 'release' ? ['--release'] : []),
      ],
      root,
      nativeEnvironment,
    );
  if (parts.packages) run([process.execPath, 'run', 'build:packages']);
}

function shim(name: string, body: string) {
  const file = join(bin, name);
  writeFileSync(
    file,
    `#!/bin/sh\n# Managed by \`bun run dev:install\` in ${root}. Do not edit.\n${body}`,
  );
  chmodSync(file, 0o755);
}

function writeShims(profile: State['profile']) {
  mkdirSync(bin, { recursive: true });
  const exports = [
    `JOINBUD_DEV_ROOT=${quote(root)}; export JOINBUD_DEV_ROOT`,
    `JOINBUD_COMPILER=${quote(target(profile, 'joinbud-compiler'))}; export JOINBUD_COMPILER`,
  ].join('\n');
  const missing = (file: string) =>
    `[ -x ${quote(file)} ] || { echo "joinbud dev: ${relative(root, file)} is missing; run bun run dev:build in ${root}" >&2; exit 127; }\n`;
  shim(
    'joinbud',
    `${exports}\n${missing(target(profile, 'joinbud'))}exec ${quote(target(profile, 'joinbud'))} "$@"\n`,
  );
  shim(
    'joinbud-compiler',
    `${missing(target(profile, 'joinbud-compiler'))}exec ${quote(target(profile, 'joinbud-compiler'))} "$@"\n`,
  );
  // The project pins its Rust toolchain under .tools; expose it without touching global Rust.
  const tools = join(root, '.tools');
  shim(
    'joinbud-cargo',
    existsSync(join(tools, 'cargo/bin/cargo'))
      ? `CARGO_HOME=${quote(join(tools, 'cargo'))}; RUSTUP_HOME=${quote(join(tools, 'rustup'))}; export CARGO_HOME RUSTUP_HOME\nPATH=${quote(join(tools, 'cargo/bin'))}:"$PATH"; export PATH\nexec cargo "$@"\n`
      : 'exec cargo "$@"\n',
  );
  writeFileSync(
    envFile,
    [
      `# Joinbud development environment, managed by \`bun run dev:install\`.`,
      `JOINBUD_DEV_HOME=${quote(home)}; export JOINBUD_DEV_HOME`,
      `case ":$PATH:" in *:${quote(bin)}:*) ;; *) PATH=${quote(bin)}:"$PATH"; export PATH ;; esac`,
      `alias jb-build=${quote(`(cd ${quote(root)} && bun run dev:build)`)}`,
      `alias jb-watch=${quote(`(cd ${quote(root)} && bun run dev:watch)`)}`,
      `alias jb-status=${quote(`(cd ${quote(root)} && bun run dev:status)`)}`,
      '',
    ].join('\n'),
  );
}

function rcFile(shell: string) {
  if (shell === 'zsh') return join(process.env.ZDOTDIR ?? homedir(), '.zshrc');
  if (shell === 'bash') return join(homedir(), '.bashrc');
  throw Error(`Unsupported shell ${shell}; use zsh or bash`);
}
function stripBlock(text: string) {
  const start = text.indexOf(begin);
  if (start === -1) return text;
  const stop = text.indexOf(end, start);
  assert(stop !== -1, `Unterminated "${begin}" block`);
  return (text.slice(0, start) + text.slice(stop + end.length)).replace(/\n{3,}/g, '\n\n');
}
function addToShell(shell: string) {
  const rc = rcFile(shell);
  const text = existsSync(rc) ? readFileSync(rc, 'utf8') : '';
  const block = `${begin}\n[ -f ${quote(envFile)} ] && . ${quote(envFile)}\n${end}\n`;
  writeFileSync(rc, `${stripBlock(text).trimEnd()}\n\n${block}`.trimStart());
  return rc;
}

/** Register each workspace package with `bun link` so `joinbud create --link` can use it live. */
function linkPackages() {
  for (const name of packages)
    run([process.execPath, 'link', '--silent'], join(root, 'packages', name));
}
function unlinkPackages() {
  for (const name of packages)
    Bun.spawnSync([process.execPath, 'unlink', '--silent'], { cwd: join(root, 'packages', name) });
}

function codeCli() {
  return [
    Bun.which('code'),
    '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code',
  ].find((path) => path && existsSync(path));
}
async function installVscode() {
  const { packageVscode } = await import('./vscode-package');
  const vsix = await packageVscode({ dev: true });
  const code = codeCli();
  if (!code) {
    console.log(`VS Code CLI not found. Install ${vsix} with "Extensions: Install from VSIX...".`);
    return;
  }
  run([code, '--install-extension', vsix, '--force']);
  console.log('Installed the Joinbud VS Code extension. It starts `joinbud` from PATH.');
}
function installZed() {
  run([process.execPath, 'scripts/editor-build.ts', 'zed'], root, nativeEnvironment);
  console.log(
    [
      'Zed: open the command palette, run "zed: install dev extension" and choose',
      `  ${join(root, 'editors/zed')}`,
      'This is a one-time step. The extension starts `joinbud` from PATH, so later CLI',
      'rebuilds only need "editor: restart language server".',
    ].join('\n'),
  );
}

function stamp(file: string) {
  if (!existsSync(file)) return 'missing';
  return `${new Date(statSync(file).mtimeMs).toISOString()} ${relative(root, file)}`;
}
function status() {
  const state = readState();
  if (!state) {
    console.log(`No dev install at ${home}. Run bun run dev:install.`);
    return;
  }
  const onPath = (process.env.PATH ?? '').split(':').includes(bin);
  const code = codeCli();
  const resolved = capture(['sh', '-c', 'command -v joinbud']) ?? 'not found';
  console.log(
    [
      `Dev home     ${home}`,
      `Checkout     ${state.root}${state.root === root ? '' : '  (differs from this checkout)'}`,
      `Profile      ${state.profile}`,
      `PATH         ${onPath ? 'includes the shims' : `missing; source ${envFile}`}`,
      `joinbud      resolves to ${resolved}`,
      `Version      ${capture([join(bin, 'joinbud'), '--version']) ?? 'unavailable'}`,
      `CLI build    ${stamp(target(state.profile, 'joinbud'))}`,
      `Compiler     ${stamp(target(state.profile, 'joinbud-compiler'))}`,
      `Shell        ${state.rc ? `sourced from ${state.rc}` : `not configured; add ". ${envFile}"`}`,
      `VS Code      ${code ? (capture([code, '--list-extensions'])?.includes('joinbud.joinbud-editor') ? 'extension installed' : 'extension not installed') : 'CLI not found'}`,
      `Zed          ${existsSync(join(homedir(), 'Library/Application Support/Zed/extensions/installed/joinbud-lsp')) ? 'extension installed' : 'install with "zed: install dev extension"'}`,
    ].join('\n'),
  );
}

async function install() {
  const previous = readState();
  const profile = flag('--release') ? 'release' : (previous?.profile ?? 'debug');
  if (!flag('--skip-build')) build(profile);
  writeShims(profile);
  linkPackages();
  const shell = option('--shell') ?? previous?.shell;
  const state: State = { root, profile, shell, rc: shell ? addToShell(shell) : undefined };
  writeFileSync(stateFile, JSON.stringify(state, null, 2));
  if (flag('--vscode')) await installVscode();
  if (flag('--zed')) installZed();
  console.log(
    state.rc
      ? `Added the Joinbud dev environment to ${state.rc}. Open a new shell or run: . ${envFile}`
      : `Shims are in ${bin}. Add this line to your shell startup file, or rerun with --shell zsh:\n  . ${envFile}`,
  );
  status();
}

function uninstall() {
  const state = readState();
  if (state?.rc && existsSync(state.rc))
    writeFileSync(state.rc, stripBlock(readFileSync(state.rc, 'utf8')));
  unlinkPackages();
  // Remove only what install wrote, so a JOINBUD_DEV_HOME pointing at a shared folder is safe.
  for (const path of [bin, envFile, stateFile]) rmSync(path, { recursive: true, force: true });
  if (existsSync(home) && readdirSync(home).length === 0) rmSync(home, { recursive: true });
  console.log(
    `Removed the development install from ${home}${state?.rc ? ` and its block in ${state.rc}` : ''}. Editor extensions stay installed; remove them from the editor if needed.`,
  );
}

function rebuild() {
  const profile = flag('--release') ? 'release' : (readState()?.profile ?? 'debug');
  const only = flag('--native') || flag('--packages');
  build(profile, {
    native: !only || flag('--native'),
    packages: !only || flag('--packages'),
  });
  console.log(capture([target(profile, 'joinbud'), '--version']));
}

async function watchSources() {
  const profile = flag('--release') ? 'release' : (readState()?.profile ?? 'debug');
  let pending: { native: boolean; packages: boolean } | undefined;
  let running = false;
  const flush = () => {
    if (running || !pending) return;
    const parts = pending;
    pending = undefined;
    running = true;
    try {
      build(profile, parts);
      console.log(
        `[${new Date().toLocaleTimeString()}] ${capture([target(profile, 'joinbud'), '--version'])}`,
      );
    } catch (error) {
      console.error(
        `[${new Date().toLocaleTimeString()}] build failed: ${(error as Error).message}`,
      );
    } finally {
      running = false;
      if (pending) setTimeout(flush, 50);
    }
  };
  const schedule = (part: 'native' | 'packages') => {
    pending = { native: false, packages: false, ...pending, [part]: true };
    setTimeout(flush, 300);
  };
  const ignored = /(^|\/)(dist|node_modules|target|\.joinbud)(\/|$)/;
  watch(join(root, 'crates'), { recursive: true }, (_event, file) => {
    if (file && !ignored.test(file)) schedule('native');
  });
  for (const name of packages)
    watch(join(root, 'packages', name, 'src'), { recursive: true }, () => schedule('packages'));
  console.log(`Watching crates/ and packages/*/src for ${profile} rebuilds. Press Ctrl+C to stop.`);
  schedule('native');
  await new Promise(() => {});
}

const command = process.argv[2];
const commands: Record<string, () => unknown> = {
  install,
  uninstall,
  status,
  build: rebuild,
  watch: watchSources,
};
assert(
  command && command in commands,
  `Usage: bun scripts/dev-install.ts ${Object.keys(commands).join('|')}`,
);
await commands[command]();
