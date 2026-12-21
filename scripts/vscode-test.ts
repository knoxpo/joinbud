import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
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
  JSON.stringify({
    name: 'joinbud-editor-fixture',
    main: 'fixture.ts',
    private: true,
    dependencies: { '@joinbud/signals': '*', '@joinbud/router': '*' },
  }),
);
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
// A compute crate with one function that cannot be bound, and a module that imports it.
mkdirSync(resolve(fixture, 'native/src'), { recursive: true });
mkdirSync(resolve(fixture, '.joinbud/compute'), { recursive: true });
writeFileSync(
  resolve(fixture, 'native/Cargo.toml'),
  '[package]\nname = "native"\n\n[dependencies]\njoinbud-compute = "0.1"\n',
);
writeFileSync(
  resolve(fixture, 'native/src/lib.rs'),
  'use joinbud_compute::export;\n\n#[export]\npub fn scale_all(a: u32) -> u32 { a }\n\n#[export]\npub fn size(n: usize) -> u32 { 0 }\n',
);
writeFileSync(resolve(fixture, '.joinbud/compute/native.json'), '{"crate":"native"}\n');
writeFileSync(resolve(fixture, '.joinbud/compute/native.d.ts'), '// from an earlier build\n');
writeFileSync(
  resolve(fixture, 'compute.ts'),
  "import { scaleAll, size } from 'virtual:joinbud/compute/native';\nscaleAll(1);\n",
);
const benchmark = process.argv.includes('--benchmark');
const workspace = resolve(root, 'test-results/editor.code-workspace');
if (!benchmark) {
  const plain = resolve(root, 'test-results/editor-plain');
  mkdirSync(plain, { recursive: true });
  writeFileSync(resolve(plain, 'package.json'), JSON.stringify({ name: 'plain' }));
  writeFileSync(resolve(plain, 'ordinary.ts'), 'export const name = "plain";\n');
  // Decorated functions, checked through the tsserver plugin from @joinbud/decorators.
  const decorated = resolve(root, 'test-results/editor-decorators');
  mkdirSync(resolve(decorated, 'node_modules/@joinbud'), { recursive: true });
  rmSync(resolve(decorated, 'node_modules/@joinbud/decorators'), { force: true });
  symlinkSync(
    resolve(root, 'packages/decorators'),
    resolve(decorated, 'node_modules/@joinbud/decorators'),
  );
  writeFileSync(
    resolve(decorated, 'package.json'),
    JSON.stringify({ name: 'decorated', dependencies: { '@joinbud/decorators': '*' } }),
  );
  writeFileSync(
    resolve(decorated, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        module: 'esnext',
        moduleResolution: 'bundler',
        allowImportingTsExtensions: true,
      },
    }),
  );
  writeFileSync(
    resolve(decorated, 'deco.ts'),
    "import { defineDecorator } from '@joinbud/decorators';\nexport const cache = (ttl: number) =>\n  defineDecorator('cache', (fn: (id: string) => Promise<string>) => fn);\n",
  );
  writeFileSync(
    resolve(decorated, 'users.ts'),
    "import { cache } from './deco.ts';\n\n@cache('sixty')\nexport async function getUser(id: string) {\n  const n: number = id;\n  return id;\n}\n",
  );
  writeFileSync(
    workspace,
    JSON.stringify({ folders: [{ path: fixture }, { path: plain }, { path: decorated }] }),
  );
}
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
      // JOINBUD_VSCODE_EXTENSION selects the bundled package stage instead of the source folder.
      enabled ? resolve(root, process.env.JOINBUD_VSCODE_EXTENSION ?? 'editors/vscode') : control,
      '--extensionTestsPath',
      resolve(root, 'editors/vscode/test/host.cjs'),
      benchmark ? fixture : workspace,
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
  // A host that never reports would otherwise hold the job until the runner gives up.
  const stuck = setTimeout(() => {
    console.error('VS Code did not finish in 5 minutes. Its logs:');
    Bun.spawnSync(
      [
        'sh',
        '-c',
        `find "${profile}/logs" -name '*.log' -size +0 -exec sh -c 'echo "--- $1"; tail -n 40 "$1"' _ {} \\;`,
      ],
      { stdout: 'inherit', stderr: 'inherit' },
    );
    // The command-line launcher is not the editor; the editor is found by its profile.
    Bun.spawnSync(['pkill', '-f', profile]);
    child.kill();
    process.exit(1);
  }, 5 * 60_000);
  // The editor sometimes stays open after the tests have reported and the extension host has
  // gone (seen on the macOS runner). The report is the result; a host still open 20 seconds
  // after writing it is closed here.
  let reported = 0;
  let closed = false;
  const linger = setInterval(() => {
    if (!reported && existsSync(resultPath)) reported = Date.now();
    if (reported && !closed && Date.now() - reported > 20_000) {
      closed = true;
      console.log('VS Code reported and stayed open; closing it.');
      Bun.spawnSync(['pkill', '-f', profile]);
      child.kill();
    }
  }, 1000);
  const exit = await child.exited;
  clearTimeout(stuck);
  clearInterval(linger);
  // Give the language server a moment to follow the editor it was closed with.
  if (closed) await Bun.sleep(2000);
  const code = closed ? 0 : exit;
  if (code !== 0 && !existsSync(resultPath)) process.exit(code);
  const report = await Bun.file(resultPath).json();
  if (report.failure) throw Error(report.failure);
  if (code !== 0) process.exit(code);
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
  const [joinbud, baseline] = results;
  // A-90: Joinbud must leave the TypeScript semantic tokens exactly as the control host sees them.
  if (joinbud.semanticTokens !== baseline.semanticTokens)
    throw Error(
      `TS semantic tokens differ with Joinbud enabled: ${joinbud.semanticTokens} vs ${baseline.semanticTokens}`,
    );
  if (!joinbud.computeDiagnostics)
    throw Error('Rust compute diagnostics were not verified in the real host');
  console.log(
    `Decorated module: ${joinbud.decorators} with Joinbud, ${baseline.decorators} without`,
  );
  if (!joinbud.decorators?.includes('2345') || joinbud.decorators.includes('1206'))
    throw Error(
      `Decorated functions were not checked through the tsserver plugin: ${joinbud.decorators}`,
    );
  if (!baseline.decorators?.includes('1206'))
    throw Error('The control host did not report TS1206, so the decorator check proves nothing');
  if (!joinbud.routeRefactorAndNavigation || !joinbud.mixedWorkspaceAndRestart)
    throw Error('Joinbud route features and restart were not verified in the real host');
}
if (benchmark)
  writeFileSync(
    resolve(root, 'test-results/editor-benchmark.json'),
    `${JSON.stringify(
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
    )}\n`,
  );
