import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { inspectRuntimeDependencies } from '../scripts/phase-dependencies';

const biome = resolve('node_modules/.bin/biome');

test('runtime dependency audit rejects indirect docs and peer tool requirements', () => {
  const root = mkdtempSync(join(tmpdir(), 'joinbud-phase-'));
  try {
    const runtime = join(root, 'package.json');
    writeFileSync(runtime, JSON.stringify({ name: 'fixture', dependencies: { helper: '1' } }));
    const helper = join(root, 'node_modules', 'helper');
    mkdirSync(helper, { recursive: true });
    for (const key of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
      writeFileSync(
        join(helper, 'package.json'),
        JSON.stringify({ name: 'helper', [key]: { 'fumadocs-core': '16' } }),
      );
      expect(() => inspectRuntimeDependencies([runtime])).toThrow(
        'Unexpected tooling/compute dependency in helper',
      );
      for (const name of ['vscode-languageclient', 'joinbud-editor', '@joinbud/lsp']) {
        writeFileSync(
          join(helper, 'package.json'),
          JSON.stringify({ name: 'helper', [key]: { [name]: '1' } }),
        );
        expect(() => inspectRuntimeDependencies([runtime])).toThrow(
          `Unexpected tooling/compute dependency in helper: ${name}`,
        );
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('A-51: DCE and parser fixtures keep semantics under a narrow check profile', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'joinbud-profile-')));
  try {
    const { $schema, ...base } = JSON.parse(readFileSync('biome.json', 'utf8'));
    const profile = (extra: object) => {
      const path = join(root, 'biome.json');
      writeFileSync(path, JSON.stringify({ ...base, vcs: { enabled: false }, ...extra }));
      return path;
    };
    const lint = (config: string, path: string) =>
      Bun.spawnSync([biome, 'lint', '--error-on-warnings', '--config-path', config, path], {
        cwd: root,
      }).exitCode;
    const dead = "function unusedHelper() {\n  return 'dead-helper-marker';\n}\n";
    for (const dir of ['fixtures/dce', 'fixtures/parser', 'app'])
      mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(
      join(root, 'fixtures/dce/effect.ts'),
      `${dead}(globalThis as Record<string, unknown>).joinbudEffect = 'retained-effect';\nexport {};\n`,
    );
    writeFileSync(join(root, 'fixtures/parser/broken.ts'), 'export const = ;\n');
    writeFileSync(join(root, 'app/dead.ts'), `${dead}export {};\n`);
    // The profile excludes the parser-error fixture and allows unused bindings only in DCE fixtures.
    const narrow = profile({
      files: { includes: [...base.files.includes, '!fixtures/parser'] },
      overrides: [
        {
          includes: ['fixtures/dce/**'],
          linter: { rules: { correctness: { noUnusedVariables: 'off' } } },
        },
      ],
    });
    expect(lint(narrow, 'fixtures')).toBe(0);
    expect(lint(narrow, 'app')).not.toBe(0);
    expect(lint(profile({}), 'fixtures')).not.toBe(0);
    const build = await Bun.build({
      entrypoints: [join(root, 'fixtures/dce/effect.ts')],
      minify: true,
    });
    const output = await build.outputs[0].text();
    expect(output).toContain('retained-effect');
    expect(output).not.toContain('dead-helper-marker');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('runtime dependency audit rejects editor protocol and host-adapter packages', () => {
  const root = mkdtempSync(join(tmpdir(), 'joinbud-phase-'));
  try {
    const runtime = join(root, 'package.json');
    for (const dep of [
      'vscode-languageclient',
      'vscode-languageserver',
      'vscode-languageserver-protocol',
      '@zed-industries/extension-api',
      'zed_extension_api',
    ]) {
      writeFileSync(runtime, JSON.stringify({ name: 'app', dependencies: { [dep]: '1' } }));
      expect(() => inspectRuntimeDependencies([runtime])).toThrow(
        `Unexpected tooling/compute dependency in app: ${dep}`,
      );
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
