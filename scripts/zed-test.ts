import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dir, '..');
const refactor = process.argv.includes('--refactor');
const mixed = process.argv.includes('--mixed');
const measure = process.argv.includes('--measure');
const startup = process.argv.includes('--startup');
const hover = process.argv.includes('--hover');
const navigate = process.argv.includes('--navigate');
const control = process.argv.includes('--control');
// The Rust file of a compute crate: Zed hands it to Joinbud, which marks what cannot be bound.
const rust = process.argv.includes('--rust');
const interactive = measure || process.argv.includes('--interactive');
assert(!control || measure || startup || hover);
assert(!startup || !interactive);
assert(!mixed || (!startup && !interactive));
assert(!navigate || !(refactor || mixed || hover || control || startup || interactive));
assert(!rust || !(refactor || mixed || hover || control || startup || interactive || navigate));
const servers = control ? ['biome', 'vtsls'] : ['joinbud', 'biome', 'vtsls'];
const mode = control ? 'control' : 'enabled';
const profile = join(root, '.tools/editors/zed-profile'),
  workspace = join(root, 'test-results/zed-workspace');
const rustFile = join(workspace, 'native/src/lib.rs');
const fixture = join(workspace, 'joinbud-zed-verification.ts'),
  settings = join(profile, 'config/settings.json');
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
  digest?: string | null;
  labels?: string[];
  edits?: number;
  targets?: { uri?: string; line?: number }[];
  version?: number;
  plain?: boolean;
  synthetic?: boolean;
  pid?: number;
  atMs?: number;
  elapsedMs?: number;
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
/** Run a command-palette action in the isolated window through macOS System Events, which
 * needs Accessibility permission for the launching app; without it, ask for the keys instead. */
function palette(pid: number, action: string) {
  const keys = [
    `tell application "System Events" to set frontmost of (first process whose unix id is ${pid}) to true`,
    'delay 0.5',
    'tell application "System Events" to keystroke "p" using {command down, shift down}',
    'delay 0.5',
    `tell application "System Events" to keystroke "${action}"`,
    'delay 0.7',
    'tell application "System Events" to key code 36',
  ];
  const run = Bun.spawnSync(['osascript', ...keys.flatMap((k) => ['-e', k])], { stderr: 'pipe' });
  if (run.exitCode !== 0)
    console.log(`Press Command+Shift+P, choose "${action}" and press Return.`);
}
function wire(name: string, bin: string, args: string[]) {
  return { binary: { path: node, arguments: [observer, name, bin, ...args] } };
}
function observed(server: string, method: string, field?: (e: Event) => boolean) {
  return events().some((e) => e.server === server && e.method === method && (!field || field(e)));
}
async function run() {
  assert(
    ['darwin', 'linux'].includes(process.platform) &&
      existsSync(settings) &&
      existsSync(join(workspace, 'package.json')) &&
      !!node,
    'A prepared, isolated Zed fixture is required',
  );
  mkdirSync(result, { recursive: true });
  writeFileSync(trace, '');
  assert(node, 'A Node runtime is required for the local vtsls instance');
  const host = command([process.env.ZED_TEST_CLI ?? join(dirname(zed), 'cli'), '--version']).trim();
  // The second launch must use the original Biome path, not the observer
  // executable installed in the temporary settings during the first launch.
  const config = JSON.parse(saved.get(settings)?.toString() ?? readFileSync(settings, 'utf8'));
  config.session = { trust_all_worktrees: true };
  config.autosave = 'off';
  config.format_on_save = 'off';
  config.show_edit_predictions = false;
  config.show_completions_on_input = measure;
  // Zed requests LSP semantic tokens only when enabled; they drive the compared highlighting.
  config.languages.TypeScript.semantic_tokens = 'full';
  // A pointer-only toolbar entry for the refactor, so the action can be chosen without a shortcut.
  config.toolbar = { ...config.toolbar, code_actions: refactor };
  config.languages.TypeScript.formatter = { language_server: { name: 'biome' } };
  config.languages.TypeScript.language_servers = servers;
  if (rust) {
    // Joinbud alone, so the check does not wait for rust-analyzer to be downloaded.
    config.languages.Rust = { language_servers: ['joinbud', '!rust-analyzer'] };
    mkdirSync(join(workspace, 'native/src'), { recursive: true });
    replace(
      join(workspace, 'native/Cargo.toml'),
      '[package]\nname = "native"\n\n[dependencies]\njoinbud-compute = "0.1"\n',
    );
    replace(
      rustFile,
      'use joinbud_compute::export;\n\n#[export]\npub fn scale_all(a: u32) -> u32 { a }\n\n#[export]\npub fn size(n: usize) -> u32 { 0 }\n',
    );
    // The profile holds an installed copy of the extension; give it this checkout's manifest,
    // which is what says the server takes Rust files.
    const manifest = readFileSync(join(root, 'editors/zed/extension.toml'), 'utf8');
    const languages = JSON.parse(/languages = (\[.*\])/.exec(manifest)?.[1] ?? '[]');
    assert(languages.includes('Rust'), 'The Zed extension does not list Rust');
    const index = join(profile, 'extensions/index.json');
    const listed = JSON.parse(readFileSync(index, 'utf8'));
    listed.extensions['joinbud-lsp'].manifest.language_servers.joinbud.languages = languages;
    replace(index, JSON.stringify(listed));
    const installed = join(profile, 'extensions/installed/joinbud-lsp/extension.toml');
    replace(
      installed,
      readFileSync(installed, 'utf8').replace(
        /languages = \[.*\]/,
        `languages = ${JSON.stringify(languages)}`,
      ),
    );
  }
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
  const text = (
    navigate
      ? [
          "import { createRouteMatcher, defineRoutes } from '@joinbud/router';",
          "export const routes=defineRoutes([{id:'home',path:''},{id:'invoice',path:'invoices'}]);",
          "const matcher=createRouteMatcher(routes,{rootId:'fixture'});",
          "matcher.href({routeId:'invoice'});",
          '',
        ]
      : refactor
        ? [
            "import {createRouteMatcher,defineRoutes} from '@joinbud/router';",
            "const routes=defineRoutes([{id:'invoice_detail',path:'invoices/:id'}]);",
            "const matcher=createRouteMatcher(routes,{rootId:'demo'});",
            "matcher.href({routeId:'invoice_detail',params:{id:'23'}});",
            "export const count: number='invalid';",
            'debugger;',
            '',
          ]
        : [
            "import { createRouteMatcher, defineRoutes } from '@joinbud/router';",
            "export const routes=defineRoutes([{id:'home',path:'a'},{id:'home',path:'b'},{id:'invoice',path:'invoices'}]);",
            "const matcher=createRouteMatcher(routes,{rootId:'fixture'});",
            "matcher.href({routeId:'wrong'});",
            "export const count: number='invalid';",
            'debugger;',
            'const item={quantity:2};',
            'item.quantity;',
            '',
          ]
  ).join('\n');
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
  const plain = join(root, 'test-results/zed-plain');
  const plainFile = join(plain, 'plain.ts');
  if (mixed) {
    mkdirSync(plain, { recursive: true });
    replace(join(plain, 'package.json'), JSON.stringify({ name: 'plain', private: true }));
    replace(join(plain, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true } }));
    replace(
      plainFile,
      "const defineRoutes = (v:unknown)=>v; export const routes=defineRoutes([{id:'home'},{id:'home'}]); export const count:number='whoops'; debugger;",
    );
  }
  const started = Date.now();
  const child = Bun.spawn(
    [
      zed,
      '--user-data-dir',
      profile,
      ...(mixed ? [plain, workspace, plainFile] : rust ? [workspace, rustFile] : [workspace]),
      // --navigate opens inside the route ID reference, after `inv`.
      navigate ? `${fixture}:4:27` : refactor ? `${fixture}:4:28` : `${fixture}:8:6`,
    ],
    {
      cwd: workspace,
      env: {
        ...process.env,
        ZED_STATELESS: '1',
        XDG_CONFIG_HOME: join(root, '.tools/editors/zed-config'),
        PATH: [dirname(native), dirname(node), process.env.PATH].join(delimiter),
        JOINBUD_ZED_TRACE: trace,
        JOINBUD_PLAIN_FILE: mixed
          ? pathToFileURL(plainFile).href
          : rust
            ? pathToFileURL(rustFile).href
            : undefined,
        JOINBUD_PLAIN_ROOT: mixed ? pathToFileURL(plain).href : undefined,
        JOINBUD_ZED_START: String(started),
        JOINBUD_ZED_ROOT: pathToFileURL(workspace).href,
        JOINBUD_ZED_FILE: pathToFileURL(fixture).href,
      },
      stdout: 'ignore',
      stderr: Bun.file(join(result, 'zed.log')),
    },
  );
  console.log('Isolated editor PID', child.pid);
  writeFileSync(join(result, 'pid'), String(child.pid));
  try {
    await until(
      () => servers.every((s) => observed(s, 'textDocument/didOpen')),
      'configured language servers opening the fixture',
      25000,
    );
    if (navigate) {
      // A-91: Joinbud completes and navigates a route ID reference in the real Zed host.
      await until(() => observed('joinbud', 'diagnostics'), 'Joinbud analyzing the fixture', 25000);
      palette(child.pid, 'editor: show completions');
      await until(
        () =>
          observed(
            'joinbud',
            'completed',
            (e) => !!e.labels?.includes('invoice') && !!e.labels?.includes('home'),
          ),
        'Joinbud route-ID completion offering home and invoice',
        600000,
      );
      palette(child.pid, 'editor: go to definition');
      const declaration = pathToFileURL(fixture).href;
      await until(
        () =>
          observed(
            'joinbud',
            'defined',
            (e) => !!e.targets?.some((t) => t.uri === declaration && t.line === 1),
          ),
        'Joinbud go-to-definition reaching the invoice declaration',
        600000,
      );
      writeFileSync(
        join(result, 'navigate.json'),
        `${JSON.stringify(
          {
            host,
            platform: process.platform,
            arch: process.arch,
            verifiedAt: new Date().toISOString(),
            events: events(),
          },
          null,
          2,
        )}\n`,
      );
      console.log('Verified Joinbud route-ID completion and go-to-definition in Zed');
      return;
    }
    if (refactor) {
      await until(
        () => observed('joinbud', 'offeredRefactor'),
        'route-ID refactor available',
        25000,
      );
      console.log(
        'Use code actions, choose Joinbud rename invoice_detail to invoice-detail, then save.',
      );
      await until(
        () => observed('joinbud', 'resolvedRefactor', (e) => e.edits === 2),
        'resolved two-site edit',
        600000,
      );
      await until(
        () => readFileSync(fixture, 'utf8') === text.replaceAll('invoice_detail', 'invoice-detail'),
        'exact saved two-site change',
        120000,
      );
      assert(servers.every((s) => observed(s, 'textDocument/didChange')));
      // In-window restart: Zed replaces the Joinbud process, which reopens the saved document
      // and reports diagnostics again without relaunching the editor.
      const spawns = () => events().filter((e) => e.server === 'joinbud' && e.method === 'spawn');
      const first = spawns()[0];
      palette(child.pid, 'editor: restart language server');
      await until(() => spawns().length > 1, 'a restarted Joinbud server', 600000);
      const second = spawns()[1];
      assert(first.pid && second.pid && first.pid !== second.pid);
      await until(
        () =>
          observed('joinbud', 'exit', (e) => (e.atMs ?? 0) <= (second.atMs ?? 0) + 5000) &&
          events().some(
            (e) =>
              e.server === 'joinbud' &&
              e.method === 'textDocument/didOpen' &&
              (e.atMs ?? 0) > (second.atMs ?? 0),
          ) &&
          events().some(
            (e) =>
              e.server === 'joinbud' &&
              e.method === 'diagnostics' &&
              (e.atMs ?? 0) > (second.atMs ?? 0),
          ),
        'the restarted server reopening the document',
        30000,
      );
      assert.equal(child.exitCode, null, 'the editor window stayed open');
      writeFileSync(
        join(result, 'refactor.json'),
        `${JSON.stringify(
          {
            host,
            platform: process.platform,
            arch: process.arch,
            verifiedAt: new Date().toISOString(),
            savedReferences: 2,
            restartedPids: [first.pid, second.pid],
            events: events(),
          },
          null,
          2,
        )}\n`,
      );
      console.log('Verified saved Joinbud route refactor and in-window restart in Zed');
      return;
    }
    await until(
      () =>
        (control ||
          observed('joinbud', 'diagnostics', (e) => !!e.rules?.includes('JB-ROUTE-001'))) &&
        observed('vtsls', 'diagnostics', (e) => !!e.rules?.includes('2322')) &&
        observed('biome', 'diagnostics', (e) => !!e.rules?.includes('lint/suspicious/noDebugger')),
      'independent Joinbud, TypeScript and Biome diagnostics',
      25000,
    );
    console.log('Received diagnostics from', servers);
    assert.equal(observed('joinbud', 'spawn'), !control);
    if (mixed) {
      await until(
        () =>
          observed('vtsls', 'plain:diagnostics', (e) => !!e.rules?.includes('2322')) &&
          observed('joinbud', 'plain:diagnostics', (e) => e.rules?.length === 0),
        'unrelated TS root',
      );
      assert(!observed('joinbud', 'plain:diagnostics', (e) => !!e.rules?.length));
      console.log('Unrelated root reported only ordinary TS diagnostics.');
      assert(observed('joinbud', 'roots', (e) => e.plain === true));
      assert(observed('joinbud', 'roots', (e) => e.plain === false));
    }
    if (rust) {
      await until(
        () =>
          observed('joinbud', 'plain:diagnostics', (e) => !!e.rules?.includes('JB-COMPUTE-001')),
        'Joinbud marking the Rust function that cannot be bound',
        25000,
      );
      writeFileSync(
        join(result, 'rust.json'),
        `${JSON.stringify({ host, platform: process.platform, arch: process.arch, verifiedAt: new Date().toISOString(), events: events() }, null, 2)}\n`,
      );
      console.log('Zed sent the Rust file to Joinbud and received JB-COMPUTE-001 for it.');
      return;
    }
    if (hover) {
      await until(
        () => observed('vtsls', 'tokens', (e) => !!e.digest),
        'TypeScript semantic tokens',
        25000,
      );
      palette(child.pid, 'editor: hover');
      await until(
        () => observed('vtsls', 'hovered', (e) => !!e.digest),
        'TypeScript hover on item.quantity',
        600000,
      );
      const last = (method: string) =>
        events().findLast((e) => e.server === 'vtsls' && e.method === method)?.digest;
      const sample = {
        host,
        mode,
        hover: last('hovered'),
        tokens: last('tokens'),
        joinbudHover: observed('joinbud', 'hovered', (e) => !!e.digest),
        events: events(),
      };
      writeFileSync(join(result, `hover-${mode}.json`), `${JSON.stringify(sample, null, 2)}\n`);
      if (!control) {
        const baseline = JSON.parse(readFileSync(join(result, 'hover-control.json'), 'utf8'));
        assert.equal(sample.hover, baseline.hover, 'TypeScript hover unchanged by Joinbud');
        assert.equal(
          sample.tokens,
          baseline.tokens,
          'TypeScript highlighting unchanged by Joinbud',
        );
        assert(!sample.joinbudHover, 'Joinbud adds no hover to an ordinary TS symbol');
      }
      console.log('Recorded', mode, 'TypeScript hover and semantic tokens');
      return;
    }
    const statuses = {
      ...(mixed ? { unrelatedWorkspace: 'passed' } : {}),
      diagnostics: 'passed',
      completion: 'unverified',
      unsavedEdit: 'unverified',
      formatting: 'unverified',
    };
    function evidence() {
      writeFileSync(
        join(result, interactive ? 'interactive.json' : mixed ? 'mixed.json' : 'diagnostics.json'),
        `${JSON.stringify({ host, platform: process.platform, arch: process.arch, verifiedAt: new Date().toISOString(), checks: statuses, events: events() }, null, 2)}\n`,
      );
    }
    assert(
      servers.every((name) => observed(name, 'initialize', (event) => event.synthetic === true)),
    );
    if (startup || measure) {
      const resources = () => {
        const pids = events().filter((e) => e.method === 'spawn' && e.pid);
        const rows = command(['ps', '-axo', 'pid=,ppid=,rss=,time='])
          .trim()
          .split('\n')
          .map((row) => row.trim().split(/\s+/));
        const sample = (server: string, pid: number) => {
          const row = rows.find(([id]) => Number(id) === pid);
          assert(row && Number(row[2]) > 0 && row[3]);
          return { server, pid, rssKiB: Number(row[2]), cpuTime: row[3] };
        };
        const result = [sample('zed', child.pid)];
        for (const { server, pid } of pids) {
          assert(pid);
          result.push(sample(server, pid));
          for (const [id, parent] of rows)
            if (Number(parent) === pid) result.push(sample(`${server} child`, Number(id)));
        }
        return result;
      };
      const ready = resources();
      if (measure) {
        console.log(
          'Repeat Backspace then dot at item.quantity 30 times. Wait for the rename prompt.',
        );
        await until(
          () =>
            events().filter(
              (e) =>
                e.server === 'vtsls' && e.method === 'completed' && e.labels?.includes('quantity'),
            ).length >= 30,
          '30 ordinary completion responses',
        );
        assert.equal(readFileSync(fixture, 'utf8'), text);
        console.log('Rename quantity to units with the TypeScript rename command, then save.');
        await until(
          () => observed('vtsls', 'renamed', (e) => e.edits === 2),
          'TypeScript rename of both references',
        );
        await until(
          () => readFileSync(fixture, 'utf8') === text.replaceAll('quantity', 'units'),
          'the exact renamed file',
        );
        assert(!observed('joinbud', 'textDocument/rename'));
        assert(
          servers.every((s) =>
            observed(s, 'textDocument/didChange', (e) => (e.version ?? 0) >= 60),
          ),
        );
      }
      assert.equal(observed('joinbud', 'spawn'), !control);
      const data = { host, mode, started, ready, end: resources(), events: events() };
      writeFileSync(
        join(result, `${startup ? 'startup' : 'measure'}-${mode}.json`),
        JSON.stringify(data),
      );
      console.log('Recorded', mode, measure ? 'completion and rename' : 'launch');
      return;
    }
    evidence();
    if (!interactive) return;
    console.log(
      'In zed-workspace, focus joinbud-zed-verification.ts on line 8 between the dot and quantity. Press Command+Shift+P, choose "editor: show completions" and press Return. Leave the suggestion open until this terminal confirms completion.',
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
    console.log(
      'Unsaved edit verified. Press Command+Shift+P, choose "editor: format" and press Return. Wait for the save prompt.',
    );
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
  if (!mixed) await run();
  else {
    const sessions = [];
    const seen = new Set<number>();
    for (let i = 0; i < 2; i++) {
      await run();
      const children = events().filter((e) => e.method === 'spawn');
      for (const server of servers) {
        assert.equal(children.filter((e) => e.server === server).length, 2);
      }
      for (const child of children) {
        assert(child.pid && !seen.has(child.pid));
        seen.add(child.pid);
      }
      await until(
        () => {
          const active = new Set(command(['ps', '-axo', 'pid=']).trim().split(/\s+/).map(Number));
          return [...seen].every((pid) => !active.has(pid));
        },
        'both roots releasing their language servers',
        7000,
      );
      sessions.push(JSON.parse(readFileSync(join(result, 'mixed.json'), 'utf8')));
    }
    writeFileSync(
      join(result, 'mixed-restart.json'),
      `${JSON.stringify({ sessions, exited: seen.size }, null, 2)}\n`,
    );
    console.log(
      'Relaunched Zed with both roots. All',
      seen.size,
      'observed server processes exited.',
    );
  }
} finally {
  try {
    for (const [file, data] of saved)
      if (data === null) rmSync(file, { force: true });
      else writeFileSync(file, data);
  } finally {
    rmSync(lock, { force: true });
  }
}
