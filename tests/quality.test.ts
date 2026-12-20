import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const biome = resolve('node_modules/.bin/biome');

function fixture(run: (cwd: string) => void) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'joinbud-gates-')));
  try {
    run(cwd);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

/** The repository configuration, applied to a directory outside version control. */
function config(cwd: string, extra: object = {}) {
  const { $schema, ...base } = JSON.parse(readFileSync('biome.json', 'utf8'));
  const path = join(cwd, 'biome.json');
  writeFileSync(path, JSON.stringify({ ...base, vcs: { enabled: false }, ...extra }));
  return path;
}

function spawn(cwd: string, ...cmd: string[]) {
  const result = Bun.spawnSync(cmd, { cwd });
  return { code: result.exitCode, output: result.stdout.toString() + result.stderr.toString() };
}

test('A-44: JSON drift fails the format check and the write command is idempotent', () => {
  fixture((cwd) => {
    const path = config(cwd);
    const json = join(cwd, 'fixture.json');
    const ts = join(cwd, 'fixture.ts');
    writeFileSync(json, '{"name":"fixture",  "items":[1,2]}');
    writeFileSync(ts, 'export const x= {a:1}');
    const format = (...args: string[]) =>
      spawn(cwd, biome, 'format', '--config-path', path, ...args, '.');
    const drift = format();
    expect(drift.code).not.toBe(0);
    expect(drift.output).toContain('fixture.json');
    expect(format('--write').code).toBe(0);
    const once = [readFileSync(json, 'utf8'), readFileSync(ts, 'utf8')];
    const second = format('--write');
    expect(second.code).toBe(0);
    expect(second.output).toContain('No fixes applied');
    expect([readFileSync(json, 'utf8'), readFileSync(ts, 'utf8')]).toEqual(once);
    expect(format().code).toBe(0);
  });
});

test('A-45: a failing child exit code reaches the aggregate quality task', () => {
  fixture((cwd) => {
    // `bun run biome` prefers a package script, so the first quality child is a stub exiting 3.
    writeFileSync(
      join(cwd, 'package.json'),
      JSON.stringify({ name: 'stub', scripts: { biome: 'bun -e "process.exit(3)"' } }),
    );
    expect(spawn(cwd, process.execPath, resolve('scripts/tasks.ts'), 'quality').code).toBe(3);
  });
});

test('A-46: a scoped exception does not exempt a sibling type alias', () => {
  fixture((cwd) => {
    const path = config(cwd, {
      overrides: [
        {
          includes: ['exempt.ts'],
          linter: { rules: { style: { useConsistentTypeDefinitions: 'off' } } },
        },
      ],
    });
    const alias = 'export type Contract = { name: string };\n';
    writeFileSync(join(cwd, 'exempt.ts'), alias);
    writeFileSync(join(cwd, 'sibling.ts'), alias);
    const lint = (file: string) =>
      spawn(cwd, biome, 'lint', '--error-on-warnings', '--config-path', path, file);
    expect(lint('exempt.ts').code).toBe(0);
    const sibling = lint('sibling.ts');
    expect(sibling.code).not.toBe(0);
    expect(sibling.output).toContain('useConsistentTypeDefinitions');
  });
});

test('format, lint and TypeScript reject separate representative defects', () => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'joinbud-gates-')));
  const file = join(cwd, 'fixture.ts');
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
