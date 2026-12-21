/**
 * T-06: bundle size of @joinbud/delta import fixtures (minified ESM; raw, gzip 9, brotli).
 * Fails when the scalar fixture exceeds its budget. Run after building the package:
 *
 *   bun benchmarks/delta/size.ts
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';

const fixtures: { name: string; budget?: number }[] = [
  { name: 'scalar', budget: 5 * 1024 },
  // Not a PRD target: a guard so the root entry cannot grow unnoticed.
  { name: 'full', budget: 5 * 1024 },
];
const rows: Record<string, { raw: number; gzip: number; brotli: number; budget?: number }> = {};
let failed = false;
for (const { name, budget } of fixtures) {
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, `fixtures/${name}.ts`)],
    minify: true,
    format: 'esm',
    target: 'browser',
  });
  if (!built.success) throw new AggregateError(built.logs, `${name} did not bundle`);
  const code = await (built.outputs[0] as Blob).text();
  const gzip = gzipSync(code, { level: 9 }).length;
  rows[name] = { raw: code.length, gzip, brotli: brotliCompressSync(code).length, budget };
  if (budget && gzip > budget) failed = true;
}
console.table(rows);
writeFileSync(
  join(import.meta.dir, 'results/size.json'),
  `${JSON.stringify({ bundler: `bun ${Bun.version}`, rows }, null, 2)}\n`,
);
if (failed) {
  console.error('A bundle is over its gzip budget');
  process.exit(1);
}
