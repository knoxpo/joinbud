import assert from 'node:assert/strict';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, relative, resolve } from 'node:path';
import { chromium, type Page, type Response as PageResponse } from 'playwright-core';

const root = resolve(import.meta.dir, '..');
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'joinbud-consumer-')));
const app = join(scratch, 'counter');
const cli = join(scratch, 'bin/joinbud');
const env = {
  ...process.env,
  // A dev install's shell exports this, which would switch `create` to linked packages.
  JOINBUD_DEV_ROOT: undefined,
  PATH: [join(scratch, 'bin'), dirname(process.execPath), process.env.PATH].join(delimiter),
  JOINBUD_COMPILER: join(scratch, 'bin/joinbud-compiler'),
  JOINBUD_BUILD_TRACE: join(scratch, 'external-build.log'),
  JOINBUD_COMPILER_TRACE: join(scratch, 'compiler-pids.log'),
  JOINBUD_NATIVE: join(scratch, 'bin/joinbud-compiler'),
};
function run(args: string[], cwd = app, failure?: RegExp) {
  const result = Bun.spawnSync(args, { cwd, env, stdout: 'pipe', stderr: 'pipe' });
  const out = result.stdout.toString(),
    log = out + result.stderr.toString();
  if (failure) {
    assert.notEqual(result.exitCode, 0, args.join(' '));
    assert.match(log, failure);
  } else assert.equal(result.exitCode, 0, `${args.join(' ')}\n${log}`);
  return out;
}
function read(name: string) {
  return readFileSync(join(app, name), 'utf8');
}
function write(name: string, text: string) {
  writeFileSync(join(app, name), text);
}
function fixture(name: string) {
  return readFileSync(join(root, 'tests/fixtures/hmr', `${name}.fixture`), 'utf8');
}
function generateFormUI() {
  const dir = 'src/form-ui';
  const widgets = join(dir, 'widgets');
  const registry = join(dir, 'registry.generated.ts');
  run([cli, 'forms', 'init']);
  assert.match(read(join(dir, 'index.ts')), /@joinbud\/forms\/ui\/styles\.css/);
  const theme = join(dir, 'styles.css');
  const localTheme = `${read(theme)}\n/* Application-owned theme */\n`;
  write(theme, localTheme);
  run([cli, 'forms', 'init']);
  assert.equal(read(theme), localTheme);

  run([cli, 'forms', 'add', 'select']);
  run([cli, 'forms', 'add', 'select', '--as', 'catalog-select']);
  run([cli, 'forms', 'add', 'custom', '--as', 'form-note']);
  run([cli, 'forms', 'add', 'currency']);
  run([cli, 'forms', 'add', 'rich-text']);
  run([cli, 'forms', 'add', 'matrix']);
  run([cli, 'forms', 'add', 'date']);
  run([cli, 'forms', 'add', 'file']);
  assert.match(read(registry), /'select': W\d/);
  assert.match(read(registry), /'catalog-select': \{ kind: 'select'/);
  assert.match(read(registry), /'form-note': \{ kind: 'custom'/);
  assert.match(read(join(widgets, 'select/index.ts')), /import '\.\/choice\/choice\.css'/);
  assert.match(read(join(widgets, 'select/choice/native-select.tsx')), /@joinbud\/forms\/ui/);
  assert.match(
    read(join(widgets, 'catalog-select/choice/content.tsx')),
    /joinbud-choice-catalog-select/,
  );
  assert.match(read(join(widgets, 'currency/input/decimal.ts')), /export function currencyFormat/);
  assert.match(
    read(join(widgets, 'rich-text/rich-text/markdown.ts')),
    /export function parseMarkdown/,
  );
  assert.match(read(join(widgets, 'matrix/choice/request.ts')), /export function/);
  assert.match(read(join(widgets, 'date/index.ts')), /DateWidget as Widget/);
  assert.match(read(join(widgets, 'date/index.ts')), /import '\.\/choice\/choice\.css'/);
  assert.match(read(join(widgets, 'date/choice/content.tsx')), /joinbud-choice-date/);
  assert.match(read(join(widgets, 'date/input/style.css')), /joinbud-input-date/);
  assert.match(read(join(widgets, 'file/index.ts')), /FileWidget as Widget/);
  assert.match(read(join(widgets, 'form-note/index.tsx')), /CustomWidgetProps<Value>/);

  const select = join(widgets, 'select/choice/select.tsx');
  const localSelect = `${read(select)}\n// Application-owned widget edit\n`;
  write(select, localSelect);
  const selectStyle = join(widgets, 'select/choice/choice.css');
  const localSelectStyle = `${read(selectStyle)}\n[data-joinbud-choice="joinbud-choice-select"] .jb-choice-trigger { --cli-choice-style: local; }\n`;
  write(selectStyle, localSelectStyle);
  const installed = read(registry);
  run([cli, 'forms', 'add', 'select']);
  assert.equal(read(select), localSelect);
  assert.equal(read(selectStyle), localSelectStyle);
  assert.equal(read(registry), installed);

  const collision = join(widgets, 'owned-select');
  mkdirSync(join(app, collision));
  const owned = join(collision, 'index.ts');
  write(owned, 'export const owned = true;\n');
  run([cli, 'forms', 'add', 'select', '--as', 'owned-select'], app, /Widget path already exists/);
  assert.equal(read(owned), 'export const owned = true;\n');
  assert.equal(read(registry), installed);

  write(
    'src/generated-form.tsx',
    `
import { field, form, group } from '@joinbud/forms';
import { handleSubmit, useField } from '@joinbud/forms/react';
import { BoundField, Field } from './form-ui/index.js';
import type { Value as Note } from './form-ui/widgets/form-note/index.js';

const destinations = [
  { value: 'east', label: 'Eastern depot' },
  { value: 'west', label: 'Western depot' },
];
const model = form({
  structure: group({
    destination: field<string>({ ui: {
      kind: 'select',
      label: 'Destination',
      vlookup: true,
      options: {
        async load({ query }) {
          return destinations.filter(({ label }) => label.toLowerCase().includes(query.toLowerCase()));
        },
        async resolveSelected(ids) {
          return ids.map((value) => ({ value, label: value === 'saved' ? 'Saved destination' : value }));
        },
      },
    } }),
    zone: field<string>({ ui: {
      kind: 'select', variant: 'catalog-select', label: 'Zone', options: destinations,
    } }),
    note: field<Note>({ ui: { kind: 'custom', variant: 'form-note', label: 'Note' } }),
    amount: field<string | null>({ ui: {
      kind: 'currency', label: 'Amount', currency: 'EUR', locale: 'de-DE',
    } }),
    due: field<string>({ ui: { kind: 'date', label: 'Due date', dateFormat: 'MM.DD.YYYY' } }),
    instructions: field<string>({ ui: { kind: 'richText', label: 'Instructions' } }),
  }),
  initialValue: () => ({
    destination: 'saved', zone: 'east', note: { text: 'App-owned widget' },
    amount: '1234.500', due: '2026-12-20', instructions: 'Pack securely',
  }),
});

export function GeneratedForm() {
  const destination = useField(model.fields.destination);
  const amount = useField(model.fields.amount);
  const due = useField(model.fields.due);
  return (
    <form onSubmit={handleSubmit(model, () => {})}>
      <BoundField binding={destination} />
      <Field node={model.fields.zone} />
      <Field node={model.fields.note} />
      <BoundField binding={amount} />
      <BoundField binding={due} />
      <Field node={model.fields.instructions} />
      <output data-generated-destination>{destination.value}</output>
      <output data-generated-amount>{amount.value}</output>
      <output data-generated-due>{due.value}</output>
    </form>
  );
}
`,
  );
}

/** `joinbud gate` from packed files, in a project whose only JoinBud package is @joinbud/gate. */
function gateProject() {
  const project = join(scratch, 'flags');
  mkdirSync(project);
  const save = (name: string, value: unknown) =>
    writeFileSync(
      join(project, name),
      typeof value === 'string' ? value : JSON.stringify(value, null, 2),
    );
  save('package.json', { name: 'flags', private: true, type: 'module' });
  run([cli, 'gate', 'doctor'], project, /npm install @joinbud\/gate/);
  // `init` works before anything is installed. Its files are checked after the installation.
  run([cli, 'gate', 'init'], project);
  run(
    [process.execPath, 'pm', 'pack', '--quiet', '--ignore-scripts', '--destination', project],
    join(root, 'packages/gate/core'),
  );
  const archive = readdirSync(project).find((name) => name.endsWith('.tgz'));
  assert(archive);
  run([process.execPath, 'add', `./${archive}`], project);
  assert(!existsSync(join(project, 'node_modules/.bin')), 'only joinbud is a command');
  save(
    'features.mjs',
    `import { defineFeatures } from '@joinbud/gate';
export const definitions = defineFeatures({
  'app.export': { kind: 'boolean', default: false, safeDefault: false },
});
`,
  );
  const config = (features: object) => ({
    ...{ schemaVersion: 1, revision: 1, project: 'shop', environment: 'production' },
    ...{ manifestId: 'default', features },
  });
  save('draft.json', config({}));
  save('context.json', { environment: 'production' });
  save('contexts.json', [{ environment: 'production' }]);
  const gate = (...args: string[]) =>
    JSON.parse(run([cli, 'gate', ...args, '--json'], project)) as Record<string, unknown>;
  assert.equal(gate('doctor').publishing, true);
  assert.equal(gate('generate', 'features.mjs').id, 'default');
  const started = ['gate/features.mjs', 'gate/draft.json'];
  assert.equal(gate('validate', ...started).ok, true);
  assert.equal(gate('publish', ...started, '--to', 'gate/live.json', '--expect', '0').revision, 1);
  assert.equal(gate('validate', 'features.mjs', 'draft.json').ok, true);
  const publish = ['publish', 'features.mjs', 'draft.json', '--to', 'live.json', '--expect'];
  assert.equal(gate(...publish, '0').revision, 1);
  save('draft.json', config({ 'app.export': { assign: true } }));
  assert.equal((gate('diff', 'live.json', 'draft.json').changes as []).length, 1);
  const simulated = gate(
    ...['simulate', 'features.mjs', 'live.json', 'draft.json', '--contexts', 'contexts.json'],
  );
  assert.equal((simulated.changes as []).length, 1);
  assert.equal(gate(...publish, '1').revision, 2);
  const explained = gate(
    ...['explain', 'features.mjs', 'live.json', 'app.export', '--context', 'context.json'],
  );
  assert.equal((explained.decision as { value: unknown }).value, true);
  assert.equal((gate('stale', 'features.mjs', 'live.json').features as []).length, 1);
  assert.equal(
    gate('rollback', 'features.mjs', 'live.json', '--to-revision', '1', '--expect', '2').revision,
    3,
  );
  const code = (...args: string[]) =>
    Bun.spawnSync([cli, 'gate', ...args], { cwd: project, env }).exitCode;
  assert.equal(code(...publish, '1'), 1);
  assert.equal(code('publish', 'features.mjs', 'draft.json'), 2);
}

/** `joinbud add` and `remove` in a monorepo, with each package manager that this machine has. */
function monorepos() {
  const archives = join(scratch, 'archives');
  mkdirSync(archives);
  run(
    [process.execPath, 'pm', 'pack', '--quiet', '--ignore-scripts', '--destination', archives],
    join(root, 'packages/gate/core'),
  );
  const checked: string[] = [];
  for (const manager of ['bun', 'npm', 'pnpm', 'yarn']) {
    if (!Bun.which(manager, { PATH: env.PATH ?? '' })) continue;
    const found = Bun.spawnSync([manager, '--version'], { cwd: scratch, env });
    if (found.exitCode !== 0) continue;
    const version = found.stdout.toString().trim();
    const repo = join(scratch, `repo-${manager}`);
    const project = join(repo, 'apps/web');
    mkdirSync(project, { recursive: true });
    const workspaces = manager === 'pnpm' ? undefined : ['apps/*'];
    if (manager === 'pnpm')
      writeFileSync(join(repo, 'pnpm-workspace.yaml'), "packages: ['apps/*']\n");
    const packageManager = `${manager}@${version}`;
    for (const [directory, manifest] of [
      [repo, { name: 'repo', private: true, packageManager, workspaces }],
      [project, { name: '@acme/web', version: '0.0.0', type: 'module' }],
    ] as const)
      writeFileSync(join(directory, 'package.json'), JSON.stringify(manifest, null, 2));
    const dependencies = () =>
      JSON.parse(readFileSync(join(project, 'package.json'), 'utf8')).dependencies ?? {};
    run([cli, 'add', 'gate', '--project', 'web', '--packages', archives, '--yes'], repo);
    assert(dependencies()['@joinbud/gate'], manager);
    // The package is found wherever this manager put it.
    const files = ['gate/features.mjs', 'gate/draft.json'];
    run([cli, 'gate', 'validate', ...files, '--project=@acme/web'], repo);
    const report = JSON.parse(run([cli, 'doctor', '--json', '--project', 'web'], repo));
    assert.equal(report.problems, 0, JSON.stringify(report, null, 2));
    run([cli, 'remove', 'gate', '--yes'], project);
    assert(!dependencies()['@joinbud/gate'], manager);
    assert(existsSync(join(project, 'gate/draft.json')), 'remove keeps the files of the project');
    checked.push(packageManager);
  }
  console.log('Added and removed a feature in a monorepo with', checked.join(', '));
}

function freePort() {
  const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
  const port = probe.port;
  probe.stop(true);
  assert(port);
  return port;
}
async function serving(
  args: string[],
  port: number,
  visit: (origin: string) => Promise<void>,
  cwd = app,
  base: Record<string, string | undefined> = env,
) {
  const child = Bun.spawn(args, {
    cwd,
    env: {
      ...base,
      ...(base === env && {
        JOINBUD_COMPILER:
          args[1] === 'dev' ? join(scratch, 'bin/compiler-trace') : env.JOINBUD_COMPILER,
      }),
      PORT: String(port),
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const log = Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  const origin = `http://127.0.0.1:${port}`;
  try {
    let ready = false;
    for (let n = 0; n < 150 && child.exitCode === null; n++) {
      try {
        ready = (await fetch(origin)).ok;
      } catch {}
      if (ready) break;
      await Bun.sleep(100);
    }
    assert(ready, `No server at ${origin}`);
    await visit(origin);
  } catch (error) {
    child.kill();
    await child.exited;
    console.error((await log).join('\n'));
    throw error;
  } finally {
    child.kill();
    await child.exited;
    await log;
  }
}
async function verify() {
  mkdirSync(join(scratch, 'bin'));
  for (const command of ['cargo', 'go', 'rustc'])
    writeFileSync(
      join(scratch, 'bin', command),
      // doctor may ask rustc for its version. Nothing else may start a Rust or Go tool.
      '#!/bin/sh\n[ "$*" = --version ] || echo "$0 $*" >> "$JOINBUD_BUILD_TRACE"\nexit 1\n',
      { mode: 0o755 },
    );
  copyFileSync(process.env.JOINBUD_CLI ?? join(root, 'target/debug/joinbud'), cli);
  copyFileSync(
    process.env.JOINBUD_COMPILER ?? join(root, 'target/debug/joinbud-compiler'),
    env.JOINBUD_COMPILER,
  );
  writeFileSync(
    join(scratch, 'bin/compiler-trace'),
    '#!/bin/sh\necho "$$" >> "$JOINBUD_COMPILER_TRACE"\nexec "$JOINBUD_NATIVE" "$@"\n',
    { mode: 0o755 },
  );
  gateProject();
  monorepos();
  const first = join(scratch, 'archive-source');
  run([cli, 'create', first], scratch);
  run([cli, 'create', app, '--packages', join(first, '.joinbud/packages')], scratch);
  rmSync(first, { recursive: true });
  run([cli, 'create', app], scratch, /existing directories/);
  // A native desktop app from the same CLI: analysis and TypeScript, no GPUI build here.
  const desk = join(scratch, 'desk');
  run([cli, 'create', desk, '--target', 'native'], scratch);
  const deskManifest = JSON.parse(readFileSync(join(desk, 'package.json'), 'utf8'));
  assert.deepEqual(deskManifest.joinbud, { entry: 'src/App.tsx', target: 'native' });
  run(
    [process.execPath, 'install', '--ignore-scripts', '--cache-dir', join(root, '.cache/bun')],
    desk,
  );
  run([cli, 'check'], desk);
  assert.equal(run([cli, 'analyze', '--json'], desk).trim(), '[]');
  run([cli, 'preview'], desk, /use joinbud run/);
  run([cli, 'dev', '--bundler', 'vite'], desk, /--bundler applies only to web/);
  run(
    [cli, 'dev', '--target', 'web', '--native-module', 'x.ts'],
    desk,
    /--native-module applies only/,
  );
  rmSync(desk, { recursive: true });
  const original = JSON.parse(read('package.json'));
  // A new project carries the agent guide, stamped with the CLI's release.
  assert.match(
    read('AGENTS.md'),
    /^# Agent guide\n\n[^\n]+\n\nWritten for Joinbud \d+\.\d+\.\d+\S*\.\n/,
  );
  const vendor = join(app, '.joinbud/packages');
  for (const name of ['forms', 'devtools', 'resource']) {
    run(
      [process.execPath, 'pm', 'pack', '--quiet', '--ignore-scripts', '--destination', vendor],
      join(root, 'packages', name),
    );
    const { version } = JSON.parse(
      readFileSync(join(root, 'packages', name, 'package.json'), 'utf8'),
    );
    const spec = `file:./.joinbud/packages/joinbud-${name}-${version}.tgz`;
    original.dependencies[`@joinbud/${name}`] = spec;
    original.overrides[`@joinbud/${name}`] = spec;
  }
  write('package.json', JSON.stringify(original, null, 2));
  const install = [process.execPath, 'install', '--cache-dir', join(root, '.cache/bun')];
  run(install);
  const lock = read('bun.lock');
  rmSync(join(app, 'node_modules'), { recursive: true });
  run([...install, '--frozen-lockfile', '--offline']);
  assert.equal(read('bun.lock'), lock);
  for (const name of Object.keys(original.overrides)) {
    const resolved = realpathSync(join(app, 'node_modules', name, 'dist/index.js'));
    assert(resolved.startsWith(`${join(app, 'node_modules')}/`), resolved);
  }
  generateFormUI();
  const savedRoutes = read('src/routes.ts');
  const savedCounter = read('src/counter.ts');
  write('src/counter.ts', `${savedCounter}\nexport const invalid:number="broken";\n`);
  run([cli, 'check'], app, /TS2322/);
  write('src/counter.ts', savedCounter);
  write(
    'src/routes.ts',
    "import {defineRoutes} from '@joinbud/router';export const routes=defineRoutes([{id:'duplicate',path:'a'},{id:'duplicate',path:'b'}]);",
  );
  run([cli, 'check'], app, /duplicate/i);
  write('src/routes.ts', savedRoutes);
  run([cli, 'check']);
  assert.match(read('.joinbud/routes.ts'), /export type NavigationTarget = RouteTarget/);
  run([cli, 'test']);
  console.log('Native doctor', run([cli, 'doctor']).trim());
  const recorded = /Benchmark recorded in (.+\.json)/.exec(run([cli, 'bench']))?.[1];
  assert(recorded, 'joinbud bench must record a report');
  const benchReport = JSON.parse(readFileSync(recorded, 'utf8'));
  assert.equal(benchReport.schemaVersion, 1);
  assert.match(benchReport.scenarioChecksum, /^[0-9a-f]{64}$/);
  assert.equal(benchReport.results.scenario, 'derived-read-after-write-v1');
  console.log('Application benchmark', recorded);
  const testScript = read('tests/counter.test.ts');
  write('tests/counter.test.ts', `${testScript}\nthrow Error('broken test');\n`);
  run([cli, 'test'], app, /broken test/);
  write('tests/counter.test.ts', testScript);
  const savedMain = read('src/main.tsx');
  for (const [filename, source] of [
    ['src/editor.joinbud.ts', 'editor'],
    ['src/activity.ts', 'activity'],
    ['src/inspection.ts', 'inspection'],
    ['src/ownership.ts', 'ownership'],
    ['src/dev.tsx', 'app'],
    ['src/panel.tsx', 'panel'],
  ])
    write(filename, fixture(source));
  assert.match(savedMain, /<\/main>/);
  write(
    'src/entry.tsx',
    "import { GeneratedForm } from './generated-form.js';\n" +
      savedMain.replace('</main>', '<GeneratedForm /></main>'),
  );
  write(
    'src/main.tsx',
    "if(import.meta.hot){void import('./dev');}else{void import('./entry');}\n",
  );
  const config = read('vite.config.ts');
  const marker = /plugins:\s*\[/;
  assert(marker.test(config));
  write(
    'vite.config.ts',
    "import {joinbudHotDescriptors} from '@joinbud/vite/hmr';\n" +
      config.replace(
        marker,
        'plugins:[joinbudHotDescriptors({binary:process.env.JOINBUD_COMPILER}),',
      ),
  );
  run([cli, 'build']);
  const report = JSON.parse(run([cli, 'analyze', '--json']));
  assert(Object.values(report.assets).length >= 2);
  assert.equal(report.buildReport.environment, 'client');
  assert.equal(typeof report.buildReport.generation, 'string');
  assert(report.nativeToolBytes.joinbud > 0 && report.nativeToolBytes['joinbud-compiler'] > 0);
  assert(
    report.sourceGraph.providerDecisions.some(
      (p: { key: string; reason: string }) =>
        p.key === 'src/editor.joinbud.ts#Editor' && p.reason.length,
    ),
  );
  for (const file of Object.keys(report.assets)) {
    assert(report.assets[file].bytes > 0);
    assert.doesNotMatch(
      read(join('dist', file)),
      /joinbudDescriptors|joinbud\.inspect\.v1|Activation unavailable; remount|isolated-consumer/,
    );
  }
  console.log(
    'Generated routes, isolated tarballs, frozen reinstall, rejected TypeScript/route/test inputs, production assets and native retention reasons verified.',
  );
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    headless: true,
  });
  try {
    const page = await browser.newPage(),
      errors: string[] = [];
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    const production = async (origin: string) => {
      await page.goto(origin);
      await page.getByRole('button', { name: 'Count 0', exact: true }).click({ timeout: 12000 });
      await page.getByRole('button', { name: 'Count 1', exact: true }).waitFor();
    };
    const preview = freePort();
    await serving(
      [cli, 'preview', '--host', '127.0.0.1', '--port', String(preview), '--strictPort'],
      preview,
      async (origin) => {
        await production(origin);
        const destination = page.getByRole('button', { name: 'Destination', exact: true });
        await destination.getByText('Saved destination', { exact: true }).waitFor();
        assert.equal(
          await destination.evaluate((control) =>
            getComputedStyle(control).getPropertyValue('--cli-choice-style').trim(),
          ),
          'local',
        );
        await destination.click();
        const results = page.getByRole('listbox');
        const eastern = results.getByRole('option', { name: 'Eastern depot', exact: true });
        await eastern.waitFor();
        await page.getByRole('searchbox', { name: 'Search choices' }).fill('Western');
        await eastern.waitFor({ state: 'detached' });
        await results.getByRole('option', { name: 'Western depot', exact: true }).click();
        await destination.getByText('Western depot', { exact: true }).waitFor();
        assert.equal(await page.locator('[data-generated-destination]').textContent(), 'west');
        assert.equal(
          await page.getByRole('textbox', { name: 'Note', exact: true }).inputValue(),
          'App-owned widget',
        );
        const amount = page.getByRole('textbox', { name: 'Amount', exact: true });
        assert.match(await amount.inputValue(), /1\.234,500/);
        await amount.fill('-123456789012345678901234,50000');
        assert.equal(
          await page.locator('[data-generated-amount]').textContent(),
          '-123456789012345678901234.50000',
        );
        const due = page.getByRole('textbox', { name: 'Due date', exact: true });
        assert.equal(await due.inputValue(), '12.20.2026');
        await page.getByRole('button', { name: 'Open calendar' }).click();
        const calendar = page.getByRole('dialog', { name: 'Choose date' });
        assert.equal(
          await calendar.evaluate((node) => getComputedStyle(node).position),
          'absolute',
        );
        await calendar.getByRole('button', { name: 'Year', exact: true }).click();
        const yearSearch = calendar.getByRole('searchbox', { name: 'Search years' });
        await yearSearch.fill('2037');
        await yearSearch.press('Enter');
        await calendar.getByRole('button', { name: 'Month', exact: true }).click();
        await calendar.getByRole('option', { name: 'May', exact: true }).click();
        await calendar.locator('[data-joinbud-date-day="2037-05-21"]').click();
        assert.equal(await due.inputValue(), '05.21.2037');
        assert.equal(await page.locator('[data-generated-due]').textContent(), '2037-05-21');
        await due.fill('11242037');
        assert.equal(await due.inputValue(), '11.24.2037');
        assert.equal(await page.locator('[data-generated-due]').textContent(), '2037-11-24');
        const instructions = page.getByRole('textbox', { name: 'Instructions', exact: true });
        await instructions.focus();
        await instructions.evaluate((node) => {
          const selected = node.ownerDocument.getSelection();
          const range = node.ownerDocument.createRange();
          range.selectNodeContents(node);
          selected?.removeAllRanges();
          selected?.addRange(range);
        });
        await page.getByRole('button', { name: 'Bulleted list', exact: true }).click();
        await page.getByRole('button', { name: 'Markdown source', exact: true }).click();
        assert.equal(await instructions.inputValue(), '- Pack securely');
      },
    );
    const target = join(scratch, 'server');
    symlinkSync(join(app, 'package.json'), join(app, 'dist/unsupported-link'));
    run([cli, 'package', '--target', 'bun', '--out', target], app, /Symlinked/);
    assert(!existsSync(target));
    unlinkSync(join(app, 'dist/unsupported-link'));
    run([cli, 'package', '--target', 'bun', '--out', target]);
    assert(existsSync(join(target, 'files.json')));
    assert(!existsSync(join(target, 'public/joinbud/compiler-report.json')));
    run([cli, 'package', '--target', 'bun', '--out', target], app, /exists/i);
    await serving([process.execPath, 'server.ts'], freePort(), production, target);
    // A-42: the package runs from a clean copy with an empty HOME and only Bun on PATH.
    const clean = join(scratch, 'clean'),
      home = join(clean, 'home'),
      onlyBun = join(clean, 'bin'),
      deployed = join(clean, 'server');
    mkdirSync(home, { recursive: true });
    mkdirSync(onlyBun);
    symlinkSync(process.execPath, join(onlyBun, 'bun'));
    cpSync(target, deployed, { recursive: true });
    const { files } = JSON.parse(readFileSync(join(deployed, 'files.json'), 'utf8')) as {
      files: Record<string, string>;
    };
    const listed = new Set(Object.values(files).map((file) => resolve(deployed, file)));
    for (const file of listed) assert(existsSync(file), `files.json lists missing ${file}`);
    for (const entry of readdirSync(deployed, { recursive: true, withFileTypes: true }))
      if (entry.isFile() && !['files.json', 'server.ts'].includes(entry.name))
        assert(listed.has(join(entry.parentPath, entry.name)), `Unlisted ${entry.name}`);
    const served = new Set<string>();
    page.on('response', (response) => {
      if (response.ok()) served.add(new URL(response.url()).pathname);
    });
    await serving(['bun', 'server.ts'], freePort(), production, deployed, {
      HOME: home,
      PATH: onlyBun,
    });
    page.removeAllListeners('response');
    assert(served.size >= 2);
    for (const path of served) assert(path in files, `Served ${path} is not in files.json`);
    await container(deployed, files, production, page);
    // The same application bundled by Bun: compiled, verified by the CLI, previewed and served
    // by Bun's development server, then rebuilt with Vite for the checks below.
    run([cli, 'build', '--bundler', 'bun']);
    assert(existsSync(join(app, 'dist/joinbud/manifest.json')));
    assert(!existsSync(join(app, 'dist/.vite')));
    const bunReport = JSON.parse(run([cli, 'analyze', '--json']));
    assert(Object.values(bunReport.assets).length >= 2);
    assert.equal(bunReport.buildReport.environment, 'client');
    for (const file of Object.keys(bunReport.assets))
      assert.doesNotMatch(read(join('dist', file)), /joinbud\.inspect\.v1|isolated-consumer/);
    const bunPreview = freePort();
    await serving(
      [cli, 'preview', '--host', '127.0.0.1', '--port', String(bunPreview), '--strictPort'],
      bunPreview,
      production,
    );
    // The HMR fixtures below use Vite's import.meta.hot API; serve the plain counter entry.
    const hotMain = read('src/main.tsx');
    write('src/main.tsx', savedMain);
    const bunDev = freePort();
    await serving(
      [cli, 'dev', '--bundler', 'bun', '--host=127.0.0.1', `--port=${bunDev}`],
      bunDev,
      production,
    );
    write('src/main.tsx', hotMain);
    run([cli, 'build', '--bundler', 'webpack'], app, /Unknown bundler webpack/);
    run([cli, 'build']);
    const dev = freePort();
    await serving(
      [cli, 'dev', '--host', '127.0.0.1', '--port', String(dev), '--strictPort'],
      dev,
      async (origin) => {
        await page.goto(origin);
        const state = page.locator('#status'),
          click = () => page.getByRole('button', { name: 'Captured increment' }).click();
        async function wait(attributes: Record<string, string | number>) {
          await page
            .locator(
              '#status' +
                Object.entries(attributes)
                  .map(([key, value]) => `[data-${key}="${value}"]`)
                  .join(''),
            )
            .waitFor({ timeout: 15000 });
        }
        await wait({
          status: 'installed',
          generation: 1,
          active: 1,
          count: 0,
          key: 'src/editor.joinbud.ts#Editor',
        });
        await page.waitForFunction(() => !!document.body.dataset.inspection);
        const inspection = JSON.parse(
          await page.evaluate(() => document.body.dataset.inspection ?? ''),
        );
        assert.equal(inspection.idle.observers, 0);
        assert.equal(inspection.observed.observers, 1);
        assert.equal(inspection.detached.observers, 0);
        assert.equal(inspection.active.cleanups, 1);
        assert.equal(inspection.cleaned.cleanups, 0);
        assert.deepEqual(
          inspection.graph.providers.find((p: { name: string }) => p.name === 'View').dependencies,
          ['Vault'],
        );
        assert(inspection.node.dirty);
        assert.equal(inspection.removed.id, inspection.node.id);
        assert.equal(inspection.removed.status, 'disposed');
        assert.equal(inspection.operation.revision, 2);
        assert.equal(inspection.operation.status, 'success');
        assert.doesNotMatch(JSON.stringify(inspection), /redacted-counter-value/);
        const nodeId = await state.getAttribute('data-id');
        const mount = await state.getAttribute('data-mount');
        await click();
        await wait({ count: 1 });
        await page.getByRole('button', { name: 'panel-a 0' }).click();
        const times: Record<string, number> = {};
        let started = performance.now();
        write('src/panel.tsx', read('src/panel.tsx').replace('panel-a', 'panel-b'));
        await page.getByRole('button', { name: 'panel-b 1' }).waitFor({ timeout: 10000 });
        times.component = performance.now() - started;
        const name = 'src/editor.joinbud.ts';
        const installed = read(name);
        const updated = installed.replace('const step = 1', 'const step = 2');
        assert.notEqual(updated, installed);
        started = performance.now();
        write(name, updated);
        await wait({ status: 'updated', generation: 2, active: 1, disposed: 1, count: 1 });
        times.compatible = performance.now() - started;
        assert.equal(await state.getAttribute('data-id'), nodeId);
        assert.equal(await state.getAttribute('data-mount'), mount);
        await click();
        await wait({ count: 3 });
        // Vite coalesces same-path changes for 50 ms. Each scenario requires a
        // distinct save, so leave that window before starting the next timer.
        const betweenSavesMs = 100;
        await Bun.sleep(betweenSavesMs);
        started = performance.now();
        write(
          name,
          updated.replace('const rejectCandidate = false', 'const rejectCandidate = true'),
        );
        await wait({ status: 'error', generation: 2, active: 1, disposed: 1, count: 3 });
        times.diagnostic = performance.now() - started;
        assert.match((await state.textContent()) ?? '', /previous generation retained/);
        await click();
        await wait({ count: 5 });
        await Bun.sleep(betweenSavesMs);
        started = performance.now();
        write(
          name,
          updated
            .replace('count-v1', 'count-v2')
            .replace('count: field<number>()', 'count: field<number>(),note:field<string>()')
            .replace('({ count: 0 })', "({ count: 0, note: '' })"),
        );
        await wait({ status: 'remount', generation: 3, active: 1, disposed: 2, count: 0 });
        times.remount = performance.now() - started;
        assert.notEqual(await state.getAttribute('data-id'), nodeId);
        assert.notEqual(await state.getAttribute('data-mount'), mount);
        await click();
        await wait({ stale: 'true', count: 0 });
        started = performance.now();
        write(
          'src/style.css',
          `${read('src/style.css')}\nbody{background-color:rgb(12, 34, 56)}\n`,
        );
        await page.waitForFunction(
          () => getComputedStyle(document.body).backgroundColor === 'rgb(12, 34, 56)',
        );
        times.css = performance.now() - started;
        const retained = [];
        if (process.argv.includes('--retention')) {
          const session = await page.context().newCDPSession(page);
          const compatible = read(name);
          for (let i = 0; i <= 100; i++) {
            if (i) {
              await Bun.sleep(betweenSavesMs);
              write(name, compatible.replace('const step = 2', `const step = ${i + 2}`));
              await wait({
                status: 'updated',
                generation: i + 3,
                active: 1,
                disposed: i + 2,
                count: 0,
              });
            }
            if (i % 10 === 0) {
              await session.send('HeapProfiler.collectGarbage');
              const heap = await session.send('Runtime.getHeapUsage');
              retained.push({ updates: i, disposed: i + 2, active: 1, usedBytes: heap.usedSize });
            }
          }
          await session.detach();
          assert.equal(retained.length, 11);
          console.log('HMR retention samples', retained);
        }
        // Route edits regenerate the saved contract without reloading the page: a running
        // document keeps its drafts and shows a notice; an invalid edit keeps the last good contract.
        const routeIds = (ids: string) =>
          page.locator(`#routes[data-ids="${ids}"]`).waitFor({ state: 'attached', timeout: 15000 });
        // Explicit routes are imported by the contract, so a regeneration shows as a new hash.
        const contractChanged = async (before: string) => {
          const deadline = Date.now() + 15000;
          while (read('.joinbud/routes.ts') === before) {
            if (Date.now() > deadline)
              throw Error(
                `route contract was not regenerated: ${await page.evaluate(() => document.querySelector('aside')?.textContent ?? 'no notice')}`,
              );
            await Bun.sleep(50);
          }
          return read('.joinbud/routes.ts');
        };
        let contract = read('.joinbud/routes.ts');
        await routeIds('home');
        await page.evaluate(() => Object.assign(window, { routeEditMarker: true }));
        const home = "{ id: 'home', path: '' }";
        assert(savedRoutes.includes(home));
        const withAbout = savedRoutes.replace(home, `${home}, { id: 'about', path: 'about' }`);
        await Bun.sleep(betweenSavesMs);
        started = performance.now();
        write('src/routes.ts', withAbout);
        contract = await contractChanged(contract);
        times.routeAdd = performance.now() - started;
        await page
          .locator('aside[data-joinbud-routes]:not([data-joinbud-routes="error"])')
          .waitFor();
        await Bun.sleep(betweenSavesMs);
        started = performance.now();
        write('src/routes.ts', withAbout.replace("id: 'about'", "id: 'profile'"));
        contract = await contractChanged(contract);
        times.routeRename = performance.now() - started;
        const lastGood = contract;
        const draft = withAbout.replace("id: 'about'", "id: 'home'");
        await Bun.sleep(betweenSavesMs);
        write('src/routes.ts', draft);
        await page.locator('aside[data-joinbud-routes="error"]').waitFor();
        assert.equal(read('src/routes.ts'), draft, 'Invalid route draft was rewritten');
        assert.equal(read('.joinbud/routes.ts'), lastGood, 'Invalid route replaced last good');
        assert(
          await page.evaluate(() => 'routeEditMarker' in window),
          'Route edit reloaded the page',
        );
        // Vite's Linux watcher drops a same-path change within 50 ms of the last one.
        await Bun.sleep(betweenSavesMs);
        write('src/routes.ts', savedRoutes);
        await contractChanged(contract);
        await page.reload();
        await routeIds('home');
        const evidence = {
          head: run(['git', 'rev-parse', 'HEAD'], root).trim(),
          retained,
          scenario: 'cli-consumer-hmr/1',
          measuredAt: new Date().toISOString(),
          chrome: browser.version(),
          bun: Bun.version,
          platform: process.platform,
          arch: process.arch,
          metric:
            'Milliseconds from fixture file write to expected browser DOM, including filesystem watcher and automation polling',
          samplesMs: times,
        };
        mkdirSync(join(root, 'test-results'), { recursive: true });
        writeFileSync(
          join(root, 'test-results/cli-hmr.json'),
          `${JSON.stringify(evidence, null, 2)}\n`,
        );
        console.log('Observed CLI edit timings (ms)', times);
      },
    );
    const pids = readFileSync(env.JOINBUD_COMPILER_TRACE, 'utf8').trim().split(/\s+/).map(Number);
    assert(pids.length >= 1 && pids.every((n) => Number.isInteger(n) && n > 0));
    function alive(pid: number) {
      try {
        process.kill(pid, 0);
        return true;
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code === 'ESRCH') return false;
        throw cause;
      }
    }
    for (let n = 0; n < 100 && pids.some(alive); n++) await Bun.sleep(30);
    assert.deepEqual(
      pids.filter(alive),
      [],
      'Development server retained native compiler processes',
    );
    assert.deepEqual(errors, []);
    console.log(
      `Chrome ${browser.version()} verified production preview, local Bun package (clean HOME/PATH, complete files.json), route HMR with last-good retention, native descriptor identity, compatible transfer, last-good retention, remount, stale callback rejection and CSS HMR.`,
    );
  } finally {
    await browser.close();
  }
  assert(
    !existsSync(env.JOINBUD_BUILD_TRACE),
    'Application commands attempted a Cargo/Rust/Go build',
  );
}
// A-42: the packaged output alone, copied into a fresh `oven/bun` container pinned to the
// repo's Bun, serves the counter page and every asset it requests is listed in files.json.
async function container(
  deployed: string,
  files: Record<string, string>,
  visit: (origin: string) => Promise<void>,
  page: Page,
) {
  const bunImage = 'oven/bun:1.4.5';
  // Bun.spawnSync throws when the executable is missing, so a machine without Docker skips too.
  if (
    !Bun.which('docker') ||
    Bun.spawnSync(['docker', 'info'], { stdout: 'ignore', stderr: 'ignore' }).exitCode !== 0
  ) {
    console.log(`Skipping the ${bunImage} container check (A-42): docker info failed.`);
    return;
  }
  const docker = (...args: string[]) => run(['docker', ...args], scratch);
  const port = freePort();
  const name = `joinbud-consumer-${process.pid}-${port}`;
  const origin = `http://127.0.0.1:${port}`;
  try {
    docker(
      'create',
      ...['--name', name, '--workdir', '/app', '--env', 'HOST=0.0.0.0', '--env', 'PORT=3000'],
      ...['--publish', `127.0.0.1:${port}:3000`, bunImage, 'bun', 'server.ts'],
    );
    docker('cp', `${deployed}/.`, `${name}:/app`);
    docker('start', name);
    const inside = docker('exec', name, 'find', '/app', '-type', 'f').trim().split('\n').sort();
    const outside = readdirSync(deployed, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => `/app/${relative(deployed, join(entry.parentPath, entry.name))}`)
      .sort();
    assert.deepEqual(inside, outside, 'Container holds files beyond the package');
    let ready = false;
    for (let n = 0; n < 150 && !ready; n++) {
      try {
        ready = (await fetch(origin)).ok;
      } catch {}
      if (!ready) await Bun.sleep(100);
    }
    assert(ready, `No container server at ${origin}`);
    const served = new Set<string>();
    const record = (response: PageResponse) => {
      if (response.ok() && response.url().startsWith(origin))
        served.add(new URL(response.url()).pathname);
    };
    page.on('response', record);
    try {
      await visit(origin);
    } finally {
      page.off('response', record);
    }
    assert(served.size >= 2, `Container served only ${[...served]}`);
    for (const path of served) assert(path in files, `Container served unlisted ${path}`);
    console.log(`${bunImage} container served the package; requested assets`, [...served]);
  } catch (error) {
    const logs = Bun.spawnSync(['docker', 'logs', name], { stdout: 'pipe', stderr: 'pipe' });
    console.error(logs.stdout.toString() + logs.stderr.toString());
    throw error;
  } finally {
    Bun.spawnSync(['docker', 'rm', '--force', name], { stdout: 'ignore', stderr: 'ignore' });
  }
}
try {
  await verify();
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
