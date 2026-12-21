/**
 * Type-checks what each example page shows: the teaching regions plus the imports they use.
 * The verification below the regions is hidden from readers, so the shown code must stand on its own.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { teachingCode, teachingTabs } from './regions';

const docs = join(import.meta.dir, '..');
const examples = join(docs, 'examples');
const out = join(docs, '.source', 'teaching');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const file of readdirSync(examples).filter((name) => /\.tsx?$/.test(name))) {
  const source = readFileSync(join(examples, file), 'utf8');
  // The whole page, and each React / Without React tab, must compile on its own.
  const shown = [
    { name: file, code: teachingCode(source, file) },
    ...(teachingTabs(source, file) ?? []).map((tab, index) => ({
      name: file.replace(/(\.tsx?)$/, `.tab${index}$1`),
      code: tab.code,
    })),
  ];
  for (const { name, code } of shown) {
    if (/\bassert\b/.test(code.replace(/\/\/.*$/gm, ''))) {
      throw new Error(`The page for ${file} shows assertions; keep them below the #region blocks`);
    }
    writeFileSync(join(out, name), `${code}\nexport {};\n`);
  }
}
writeFileSync(
  join(out, 'tsconfig.json'),
  JSON.stringify({ extends: '../../tsconfig.json', include: ['*.ts', '*.tsx'] }),
);
// The pages show `@decorator` functions, so check them as written through the decorators CLI.
const cli = join(docs, '../../packages/decorators/dist/cli.js');
const result = Bun.spawnSync(['bun', cli, 'typecheck', '-p', join(out, 'tsconfig.json')], {
  stdout: 'inherit',
  stderr: 'inherit',
});
if (result.exitCode !== 0) {
  throw new Error('An example page shows code that does not compile on its own');
}
console.log('Every example page shows self-contained code with no assertions.');
