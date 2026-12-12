import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dir, '..');
const interactive = process.argv.includes('--interactive');
const profile = join(root, '.tools/editors/zed-profile'),
  workspace = join(root, 'test-results/zed-workspace');
const fixture = join(workspace, 'joinbud-zed-verification.ts'),
  settings = join(profile, 'config/settings.json'),
  keymap = join(profile, 'config/keymap.json');
const result = join(root, 'test-results/zed-host'),
  trace = join(result, 'trace.jsonl');
const zed = process.env.ZED_BINARY ?? '/Applications/Zed.app/Contents/MacOS/zed';
const native = process.env.JOINBUD_CLI ?? join(root, 'target/debug/joinbud');
const nodeDirectory = join(profile, 'node');
const node =
  process.env.ZED_TEST_NODE ??
  (existsSync(nodeDirectory)
    ? readdirSync(nodeDirectory)
        .map((name) => join(nodeDirectory, name, 'bin/node'))
        .find(existsSync)
    : undefined) ??
  Bun.which('node');
const observer = join(root, 'editors/zed/test/observe.cjs');
let stopped = false;
process.once('SIGINT', () => {
  stopped = true;
});
process.once('SIGTERM', () => {
  stopped = true;
});
const saved = new Map<string, Buffer | null>();
function replace(file: string, text: string) {
  if (!saved.has(file)) saved.set(file, existsSync(file) ? readFileSync(file) : null);
  writeFileSync(file, text);
}
interface Event {
  server: string;
  method: string;
  rules?: string[];
  labels?: string[];
  edits?: number;
  version?: number;
  synthetic?: boolean;
}
function events(): Event[] {
  return readFileSync(trace, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
}
async function until(check: () => boolean, what: string, timeout = interactive ? 600000 : 16000) {
  const start = performance.now();
  while (performance.now() - start < timeout) {
    if (stopped) throw Error('Isolated Zed test interrupted');
    if (check()) return;
    await Bun.sleep(100);
  }
  throw Error(`Timed out waiting for ${what}`);
}
function command(args: string[]) {
  const child = Bun.spawnSync(args, { stdout: 'pipe', stderr: 'pipe' });
  assert.equal(child.exitCode, 0, child.stderr.toString());
  return child.stdout.toString();
}
function wire(name: string, bin: string, args: string[]) {
  return { binary: { path: node, arguments: [observer, name, bin, ...args] } };
}
function observed(server: string, method: string, field?: (e: Event) => boolean) {
  return events().some((e) => e.server === server && e.method === method && (!field || field(e)));
}
async function run() {
  assert(
    process.platform === 'darwin' &&
      existsSync(settings) &&
      existsSync(join(workspace, 'package.json')) &&
      !!node,
    'A prepared, isolated macOS Zed fixture is required',
  );
  mkdirSync(result, { recursive: true });
  writeFileSync(trace, '');
  assert(node, 'A Node runtime is required for the local vtsls instance');
  const host = command([join(dirname(zed), 'cli'), '--version']).trim();
  const config = JSON.parse(readFileSync(settings, 'utf8'));
  config.session = { trust_all_worktrees: true };
  config.autosave = 'off';
  config.format_on_save = 'off';
  config.show_edit_predictions = false;
  config.show_completions_on_input = false;
  config.languages.TypeScript.formatter = { language_server: { name: 'biome' } };
  config.languages.TypeScript.language_servers = ['joinbud', 'biome', 'vtsls'];
  const biome = config.lsp.biome.binary.path;
  config.lsp = {
    joinbud: wire('joinbud', native, ['lsp', '--stdio']),
    vtsls: wire('vtsls', node, [
      join(profile, 'languages/vtsls/node_modules/@vtsls/language-server/bin/vtsls.js'),
      '--stdio',
    ]),
    biome: wire('biome', biome, ['lsp-proxy']),
  };
  replace(settings, JSON.stringify(config));
  replace(
    keymap,
    JSON.stringify([
      {
        context: 'Editor',
        bindings: {
          'cmd-alt-1': 'editor::ShowCompletions',
          'cmd-alt-2': 'editor::Format',
        },
      },
    ]),
  );
  const text = [
    "import { createRouteMatcher, defineRoutes } from '@joinbud/router';",
    "export const routes=defineRoutes([{id:'home',path:'a'},{id:'home',path:'b'},{id:'invoice',path:'invoices'}]);",
    "const matcher=createRouteMatcher(routes,{rootId:'fixture'});",
    "matcher.href({routeId:'wrong'});",
    "export const count: number='invalid';",
    'debugger;',
    'const item={quantity:2};',
    'item.quantity;',
    '',
  ].join('\n');
  const manifest = join(workspace, 'package.json'),
    tsconfig = join(workspace, 'tsconfig.json');
  replace(
    manifest,
    JSON.stringify({
      ...JSON.parse(readFileSync(manifest, 'utf8')),
      main: 'joinbud-zed-verification.ts',
    }),
  );
  const types = JSON.parse(readFileSync(tsconfig, 'utf8'));
  types.include = ['joinbud-zed-verification.ts'];
  types.compilerOptions.paths = {
    '@joinbud/router': [`./${relative(workspace, join(root, 'packages/router/dist/index.d.ts'))}`],
  };
  replace(tsconfig, JSON.stringify(types));
  replace(fixture, text);
  const child = Bun.spawn([zed, '--user-data-dir', profile, workspace, `${fixture}:8:6`], {
    cwd: workspace,
    env: {
      ...process.env,
      ZED_STATELESS: '1',
      XDG_CONFIG_HOME: join(root, '.tools/editors/zed-config'),
      PATH: [dirname(native), dirname(node), process.env.PATH].join(delimiter),
      JOINBUD_ZED_TRACE: trace,
      JOINBUD_ZED_ROOT: pathToFileURL(workspace).href,
      JOINBUD_ZED_FILE: pathToFileURL(fixture).href,
    },
    stdout: 'ignore',
    stderr: Bun.file(join(result, 'zed.log')),
  });
  console.log('Isolated editor PID', child.pid);
  writeFileSync(join(result, 'pid'), String(child.pid));
  try {
    await until(
      () => ['biome', 'joinbud', 'vtsls'].every((s) => observed(s, 'textDocument/didOpen')),
      'three language servers opening the fixture',
      25000,
    );
    await until(
      () =>
        observed('joinbud', 'diagnostics', (e) => !!e.rules?.includes('JB-ROUTE-001')) &&
        observed('vtsls', 'diagnostics', (e) => !!e.rules?.includes('2322')) &&
        observed('biome', 'diagnostics', (e) => !!e.rules?.includes('lint/suspicious/noDebugger')),
      'independent Joinbud, TypeScript and Biome diagnostics',
      25000,
    );
    console.log('Received independent framework, TypeScript and Biome diagnostics.');
    const statuses = {
      diagnostics: 'passed',
      completion: 'unverified',
      unsavedEdit: 'unverified',
      formatting: 'unverified',
    };
    function evidence() {
      writeFileSync(
        join(result, interactive ? 'interactive.json' : 'diagnostics.json'),
        `${JSON.stringify({ host, platform: process.platform, arch: process.arch, verifiedAt: new Date().toISOString(), checks: statuses, events: events() }, null, 2)}\n`,
      );
    }
    assert(
      ['joinbud', 'vtsls', 'biome'].every((name) =>
        observed(name, 'initialize', (event) => event.synthetic === true),
      ),
    );
    evidence();
    if (!interactive) return;
    console.log(
      'In the joinbud-zed-verification.ts tab of zed-workspace, leave the cursor immediately after item. on line 8 and press Command+Option+1 for completion.',
    );
    await until(
      () => observed('vtsls', 'completed', (e) => !!e.labels?.includes('quantity')),
      'ordinary TypeScript completion',
    );
    statuses.completion = 'passed';
    evidence();
    console.log('Completion verified. Press Escape, then Space. Leave the change unsaved.');
    await until(
      () => ['joinbud', 'vtsls', 'biome'].every((s) => observed(s, 'textDocument/didChange')),
      'versioned unsaved change in each server',
    );
    assert.equal(readFileSync(fixture, 'utf8'), text);
    statuses.unsavedEdit = 'passed';
    evidence();
    console.log('Unsaved edit verified. Press Command+Option+2 to format with Biome.');
    await until(
      () => observed('biome', 'formatted', (e) => (e.edits ?? 0) > 0),
      'Biome formatting edits',
    );
    console.log('Received Biome formatting edits. Press Command+S to save the formatted fixture.');
    await until(() => readFileSync(fixture, 'utf8') !== text, 'formatted file saved by Zed');
    const formatted = readFileSync(fixture, 'utf8');
    assert.match(formatted, /const item = \{ quantity: 2 \}/);
    assert(!observed('joinbud', 'textDocument/formatting'));
    statuses.formatting = 'passed';
    evidence();
    console.log(
      'Verified Zed completion, unsaved change, three-server diagnostics and Biome formatting.',
    );
  } finally {
    if (child.exitCode === null) child.kill();
    await Promise.race([child.exited, Bun.sleep(3000)]);
    if (child.exitCode === null) {
      child.kill('SIGKILL');
      await child.exited;
    }
  }
}
mkdirSync(result, { recursive: true });
const lock = join(result, 'active-run');
writeFileSync(lock, String(process.pid), { flag: 'wx' });
try {
  await run();
} finally {
  try {
    for (const [file, data] of saved)
      if (data === null) rmSync(file, { force: true });
      else writeFileSync(file, data);
  } finally {
    rmSync(lock, { force: true });
  }
}
