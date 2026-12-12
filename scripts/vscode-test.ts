import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const app =
  process.env.VSCODE_CLI ??
  resolve(root, '.tools/editors/Visual Studio Code.app/Contents/Resources/app/bin/code');
const localProfile = resolve(root, '.tools/editors/vscode-profile');
// VS Code puts its main IPC socket inside the profile; macOS caps socket paths at 103 bytes.
const profile =
  localProfile.length > 80
    ? resolve(
        tmpdir(),
        `joinbud-vscode-${createHash('sha256').update(root).digest('hex').slice(0, 12)}`,
      )
    : localProfile;
const extensions = resolve(root, '.tools/editors/vscode-extensions');
const fixture = resolve(root, 'test-results/editor-workspace');
const input = resolve(root, 'target/debug/joinbud');
const binarySha256 = createHash('sha256').update(readFileSync(input)).digest('hex');
const bin = resolve(root, 'test-results/editor-binaries', binarySha256);
mkdirSync(bin, { recursive: true });
const binary = resolve(bin, 'joinbud');
if (!existsSync(binary)) {
  copyFileSync(input, binary);
  chmodSync(binary, 0o755);
}
if (!existsSync(app)) throw new Error('Set VSCODE_CLI to the VS Code command-line executable');
const resultPath = resolve(root, 'test-results/vscode-host.json');
mkdirSync(resolve(root, 'test-results'), { recursive: true });
rmSync(resultPath, { force: true });
mkdirSync(resolve(fixture, '.vscode'), { recursive: true });
writeFileSync(
  resolve(fixture, 'fixture.ts'),
  "import '@joinbud/signals';\nexport const wrong: number = 'x';\ndebugger;\nconst item={quantity:2};\nexport const total=item.quantity;\n",
);
writeFileSync(
  resolve(fixture, 'package.json'),
  // The extension only starts in Joinbud projects (LSP-15), so the fixture must be one.
  JSON.stringify({
    name: 'joinbud-editor-fixture',
    private: true,
    dependencies: { '@joinbud/signals': 'workspace:*' },
  }),
);
// A real route graph so the host test exercises Joinbud features, not only coexistence.
writeFileSync(
  resolve(fixture, 'routes.ts'),
  "import { createRouteMatcher, defineRoutes } from '@joinbud/router';\nexport const routes = defineRoutes([{ id: 'home', path: '' }, { id: 'home', path: 'dup' }, { id: 'invoice', path: 'invoices/:id' }]);\nconst m = createRouteMatcher(routes, { rootId: 'r' });\nm.href({ routeId: 'invoice', params: { id: '1' } });\n",
);
writeFileSync(resolve(fixture, 'joinbud.routes.json'), JSON.stringify({ entry: 'routes.ts' }));
writeFileSync(
  resolve(fixture, 'tsconfig.json'),
  JSON.stringify({ compilerOptions: { strict: true, noEmit: true }, include: ['fixture.ts'] }),
);
writeFileSync(
  resolve(fixture, 'biome.json'),
  JSON.stringify({
    root: true,
    vcs: { enabled: false },
    formatter: { enabled: true },
    linter: { enabled: true },
  }),
);
writeFileSync(
  resolve(fixture, '.vscode/settings.json'),
  JSON.stringify({
    'editor.defaultFormatter': 'biomejs.biome',
    'biome.lsp.bin': resolve(root, 'node_modules/.bin/biome'),
  }),
);
const benchmark = process.argv.includes('--benchmark');
// A-91: the functional run opens a multi-root workspace. The second root has no routes, so
// Joinbud must attribute each document to its own folder. Benchmarks keep the single folder.
const other = resolve(root, 'test-results/editor-workspace-other');
mkdirSync(other, { recursive: true });
writeFileSync(resolve(other, 'other.ts'), "export const routeId = 'invoice';\n");
const multiRoot = resolve(root, 'test-results/editor.code-workspace');
writeFileSync(
  multiRoot,
  JSON.stringify({
    folders: [{ path: fixture }, { path: other }],
    settings: { 'biome.lsp.bin': resolve(root, 'node_modules/.bin/biome') },
  }),
);
const control = resolve(root, 'test-results/empty-editor-extension');
mkdirSync(control, { recursive: true });
writeFileSync(
  resolve(control, 'package.json'),
  JSON.stringify({
    name: 'host-control',
    publisher: 'joinbud-tests',
    version: '0.0.0',
    engines: { vscode: '^1.91.0' },
  }),
);
// The functional run adds one control launch so A-90 can compare TS semantic tokens.
const order = benchmark ? [false, true, true, false, false, true, true, false] : [true, false];
const results = [];
for (const enabled of order) {
  rmSync(resultPath, { force: true });
  const child = Bun.spawn(
    [
      app,
      '--wait',
      '--disable-workspace-trust',
      '--disable-extension',
      'GitHub.copilot',
      '--disable-extension',
      'GitHub.copilot-chat',
      '--skip-welcome',
      '--skip-release-notes',
      '--disable-updates',
      '--user-data-dir',
      profile,
      '--extensions-dir',
      extensions,
      '--extensionDevelopmentPath',
      enabled ? resolve(root, 'editors/vscode') : control,
      '--extensionTestsPath',
      resolve(root, 'editors/vscode/test/host.cjs'),
      benchmark ? fixture : multiRoot,
    ],
    {
      env: {
        ...process.env,
        JOINBUD_EDITOR_REPORT: resultPath,
        JOINBUD_EDITOR_CONTROL: enabled ? '0' : '1',
        JOINBUD_EDITOR_SAMPLES: benchmark ? '30' : '1',
        PATH: [bin, process.env.PATH].join(delimiter),
      },
      stdout: 'inherit',
      stderr: 'inherit',
    },
  );
  const code = await child.exited;
  if (code !== 0) process.exit(code);
  const report = await Bun.file(resultPath).json();
  if (report.native) {
    const pid = report.native.pid;
    try {
      process.kill(pid, 0);
      throw new Error('Native editor process survived host exit');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
    delete report.native.pid;
  }
  results.push(report);
  console.log(
    `VS Code ${report.host}: ${enabled ? 'Joinbud enabled' : 'control'}, ${report.samples.length} verified edit/completion samples.`,
  );
}
if (!benchmark) {
  // A-90: Joinbud must leave the TypeScript semantic tokens exactly as the control host sees them.
  const [joinbud, baseline] = results;
  if (joinbud.semanticTokens !== baseline.semanticTokens)
    throw new Error(
      `TS semantic tokens differ with Joinbud enabled: ${joinbud.semanticTokens} vs ${baseline.semanticTokens}`,
    );
  // A-91: the enabled launch must have exercised both roots and a server restart.
  if (joinbud.routeFeatures?.multiRoot !== 2 || !joinbud.routeFeatures.restarted)
    throw new Error(
      `Multi-root restart checks did not run: ${JSON.stringify(joinbud.routeFeatures)}`,
    );
  console.log(`Joinbud route features: ${JSON.stringify(joinbud.routeFeatures)}`);
}
if (benchmark)
  writeFileSync(
    resolve(root, 'test-results/editor-benchmark.json'),
    JSON.stringify(
      {
        platform: process.platform,
        arch: process.arch,
        binarySha256,
        scope:
          'Eight isolated VS Code processes using one dedicated profile, alternating four launches per variant with 30 identical edits and completion checks per launch. Peak RSS covers the extension host. Native RSS is sampled at the end of the trace when available.',
        order,
        results,
      },
      null,
      2,
    ) + '\n',
  );
