import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const app =
  process.env.VSCODE_CLI ??
  resolve(root, '.tools/editors/Visual Studio Code.app/Contents/Resources/app/bin/code');
const profile = resolve(root, '.tools/editors/vscode-profile');
const extensions = resolve(root, '.tools/editors/vscode-extensions');
const fixture = resolve(root, 'test-results/editor-workspace');
const bin = resolve(root, 'target/debug');
if (!existsSync(app)) throw new Error('Set VSCODE_CLI to the VS Code command-line executable');
const resultPath = resolve(root, 'test-results/vscode-host.json');
mkdirSync(resolve(root, 'test-results'), { recursive: true });
rmSync(resultPath, { force: true });
mkdirSync(resolve(fixture, '.vscode'), { recursive: true });
writeFileSync(
  resolve(fixture, 'fixture.ts'),
  "import '@joinbud/signals';\nexport const wrong: number = 'x';\ndebugger;\n",
);
writeFileSync(
  resolve(fixture, 'package.json'),
  JSON.stringify({ name: 'joinbud-editor-fixture', private: true }),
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
    resolve(root, 'editors/vscode'),
    '--extensionTestsPath',
    resolve(root, 'editors/vscode/test/host.cjs'),
    fixture,
  ],
  {
    env: {
      ...process.env,
      JOINBUD_EDITOR_REPORT: resultPath,
      PATH: [bin, process.env.PATH].join(delimiter),
    },
    stdout: 'inherit',
    stderr: 'inherit',
  },
);
const code = await child.exited;
if (code !== 0) process.exit(code);
console.log(await Bun.file(resultPath).text());
