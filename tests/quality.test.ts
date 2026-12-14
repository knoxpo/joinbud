import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('format, lint and TypeScript reject separate representative defects', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'joinbud-gates-'));
  const file = join(cwd, 'fixture.ts');
  const biome = resolve('node_modules/.bin/biome');
  const config = resolve('biome.json');
  function check(cmd: string[], expected: string) {
    const result = Bun.spawnSync(cmd, { cwd });
    const output = result.stdout.toString() + result.stderr.toString();
    expect(result.exitCode).not.toBe(0);
    expect(output).toContain(expected);
  }
  try {
    writeFileSync(file, 'export const x= 1');
    check([biome, 'format', '--config-path', config, file], 'Formatter would have printed');
    writeFileSync(file, 'export type BadContract = { name: string };\n');
    check(
      [biome, 'lint', '--error-on-warnings', '--config-path', config, file],
      'useConsistentTypeDefinitions',
    );
    writeFileSync(
      file,
      "import { join } from 'node:path';\nimport { readFileSync } from 'node:fs';\nexport const data = readFileSync(join('one', 'two'));\n",
    );
    check([biome, 'ci', '--error-on-warnings', '--config-path', config, file], 'organizeImports');
    writeFileSync(file, "export const count: number = 'zero';\n");
    check([resolve('node_modules/.bin/tsc'), '--ignoreConfig', '--noEmit', file], 'TS2322');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
