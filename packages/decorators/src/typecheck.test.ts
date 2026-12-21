import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { typecheck } from './typecheck.ts';

const files: Record<string, string> = {
  'tsconfig.json': JSON.stringify({
    compilerOptions: {
      strict: true,
      module: 'esnext',
      moduleResolution: 'bundler',
      target: 'es2023',
      noEmit: true,
      allowImportingTsExtensions: true,
      types: [],
    },
    include: ['src'],
  }),
  'src/deco.ts': `import { defineDecorator } from '@joinbud/decorators';
export const cache = (ttl: number) =>
  defineDecorator('cache', (fn: (id: string) => Promise<string>) => fn);
`,
  'src/users.ts': `import { cache } from './deco.ts';

@cache('sixty')
export async function getUser(id: string) {
  const n: number = id;
  return id;
}
`,
  'src/main.ts': `import { getUser } from './users.ts';
const x: number = await getUser('1');
`,
};

function fixture() {
  // Inside the package, so `@joinbud/decorators` resolves by self-reference to dist/.
  mkdirSync(join(import.meta.dir, '../dist'), { recursive: true });
  const dir = mkdtempSync(join(import.meta.dir, '../dist/typecheck-'));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

const require = createRequire(import.meta.url);
const ts7 = join(dirname(require.resolve('typescript/package.json')), 'bin/tsc');
const root = join(
  import.meta.dir,
  '../../../node_modules/.bun/typescript@6.0.3/node_modules/typescript',
);
const ts6 = existsSync(root) ? join(root, 'bin/tsc') : undefined;

for (const [name, tsc] of [
  ['TS 7', ts7],
  ['TS 6', ts6],
] as const) {
  test.skipIf(!tsc)(`${name}: errors land on the authored lines, never TS1206`, () => {
    const dir = fixture();
    try {
      const { exitCode, output } = typecheck({ cwd: dir, tsc });
      expect(exitCode).not.toBe(0);
      expect(output).not.toContain('TS1206');
      expect(output).toContain('src/main.ts(2,7): error TS2322');
      expect(output).toContain('src/users.ts(5,9): error TS2322');
      // The bad decorator argument, at its own position on the `@` line.
      expect(output).toContain('src/users.ts(3,8): error TS2345');
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
}
