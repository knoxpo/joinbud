/**
 * Type-checks what each example page shows: the teaching regions plus the imports they use.
 * The verification below the regions is hidden from readers, so the shown code must stand on its own.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { teachingCode } from './regions';

const docs = join(import.meta.dir, '..');
const examples = join(docs, 'examples');
const out = join(docs, '.source', 'teaching');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const file of readdirSync(examples).filter((name) => /\.tsx?$/.test(name))) {
  const code = teachingCode(readFileSync(join(examples, file), 'utf8'), file);
  if (/\bassert\b/.test(code.replace(/\/\/.*$/gm, ''))) {
    throw new Error(`The page for ${file} shows assertions; keep them below the #region blocks`);
  }
  writeFileSync(join(out, file), `${code}\nexport {};\n`);
}
writeFileSync(
  join(out, 'tsconfig.json'),
  JSON.stringify({ extends: '../../tsconfig.json', include: ['*.ts', '*.tsx'] }),
);
const result = Bun.spawnSync(['bun', 'x', 'tsc', '-p', join(out, 'tsconfig.json')], {
  stdout: 'inherit',
  stderr: 'inherit',
});
if (result.exitCode !== 0) {
  throw new Error('An example page shows code that does not compile on its own');
}
console.log('Every example page shows self-contained code with no assertions.');
