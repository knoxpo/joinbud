/**
 * Size of a browser client that reads one Boolean flag: minified ES module, gzip level 9.
 *
 *   bun benchmarks/gate/size.ts [--record]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

/** `decides` says where the rules are applied. Compare only clients with the same answer. */
const fixtures = [
  { name: 'gate, defaults only', file: 'boolean', decides: 'client' },
  { name: 'gate, configured', file: 'configured', decides: 'client' },
  { name: 'gate, loads and polls', file: 'connected', decides: 'client' },
  { name: 'growthbook', file: 'contenders/growthbook', decides: 'client' },
  { name: 'gate, hydrated', file: 'hydrated', decides: 'server' },
  { name: 'unleash', file: 'contenders/unleash', decides: 'server' },
  { name: 'flagsmith', file: 'contenders/flagsmith', decides: 'server' },
  { name: 'launchdarkly', file: 'contenders/launchdarkly', decides: 'server' },
];
const version = (path: string) =>
  `${path}@${JSON.parse(readFileSync(new URL(`../../node_modules/${path}/package.json`, import.meta.url), 'utf8')).version}`;
const rows: Record<string, { decides: string; raw: number; gzip: number }> = {};
for (const { name, file, decides } of fixtures) {
  const built = await Bun.build({
    entrypoints: [new URL(`./fixtures/${file}.ts`, import.meta.url).pathname],
    minify: true,
    format: 'esm',
    target: 'browser',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  if (!built.success) throw new AggregateError(built.logs, `${name} did not bundle`);
  const code = await (built.outputs[0] as Blob).text();
  rows[name] = { decides, raw: code.length, gzip: gzipSync(code, { level: 9 }).length };
}
console.table(rows);
if (process.argv.includes('--record'))
  writeFileSync(
    new URL('./results/size.json', import.meta.url),
    `${JSON.stringify(
      {
        format: 'joinbud-gate-size',
        version: 1,
        bundler: `bun ${Bun.version}`,
        packages: [
          '@growthbook/growthbook',
          'unleash-proxy-client',
          '@flagsmith/flagsmith',
          '@launchdarkly/js-client-sdk',
        ].map(version),
        rows,
      },
      null,
      2,
    )}\n`,
  );
