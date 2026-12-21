/**
 * B-01..B-04 for the Delta kernel, one library per process (PRD §11.3: independent process
 * samples). Runs the cases of ../signals-compare.ts under Bun and Node and reports each
 * library's median as a ratio of alien-signals in the same engine.
 *
 *   bun run bench:delta        # builds @joinbud/signals and @joinbud/delta first
 *
 * Each library is measured REPEATS times, interleaved with the others, and the lowest of its
 * per-case medians is kept: background load only ever adds time, so the minimum is the
 * estimate least disturbed by it.
 *
 * Writes benchmarks/delta/results/kernel.json. The shared-process run of signals-compare.ts
 * still cross-checks every library's checksums; this file only measures.
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, loadavg, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';

const libraries = ['alien', 'preact', 'joinbud·subscribe', 'delta·subscribe', 'delta·effect'];
const engines: Record<string, string[]> = {
  bun: ['bun'],
  node: ['node', '--expose-gc'],
};
const REPEATS = 3;
const script = join(import.meta.dir, '../signals-compare.ts');
const scratch = mkdtempSync(join(tmpdir(), 'delta-kernel-'));
type Rows = Record<string, Record<string, { median: number; spread: number }>>;
const report: Record<string, { runtime: string; ratios: Record<string, Record<string, number>> }> =
  {};

for (const [engine, command] of Object.entries(engines)) {
  const medians: Record<string, Record<string, number>> = {};
  let runtime = engine;
  for (let repeat = 0; repeat < REPEATS; repeat++) {
    for (const library of libraries) {
      const out = join(scratch, `${engine}-${library}-${repeat}.json`);
      const run = Bun.spawnSync([...command, script, '--only', library, '--json', out], {
        stdout: 'ignore',
        stderr: 'inherit',
      });
      if (run.exitCode !== 0) throw new Error(`${engine} ${library} failed`);
      const data: { runtime: string; results: Rows } = JSON.parse(readFileSync(out, 'utf8'));
      runtime = data.runtime;
      for (const [name, row] of Object.entries(data.results)) {
        medians[name] ??= {};
        const cell = medians[name] as Record<string, number>;
        const median = (row[library] as { median: number }).median;
        cell[library] = Math.min(cell[library] ?? Number.POSITIVE_INFINITY, median);
      }
    }
  }
  const ratios: Record<string, Record<string, number>> = {};
  for (const [name, row] of Object.entries(medians))
    ratios[name] = Object.fromEntries(
      libraries
        .slice(1)
        .map((lib) => [lib, Number(((row[lib] as number) / (row.alien as number)).toFixed(2))]),
    );
  const middle = (lib: string) => {
    const sorted = Object.values(ratios)
      .map((row) => row[lib] as number)
      .toSorted((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)] as number;
  };
  ratios['MEDIAN of rows'] = Object.fromEntries(
    libraries.slice(1).map((lib) => [lib, middle(lib)]),
  );
  report[engine] = { runtime, ratios };
  console.log(
    `\n${runtime}: median time as a multiple of alien-signals, one process per library, best of ${REPEATS}`,
  );
  console.table(ratios);
}

writeFileSync(
  join(import.meta.dir, 'results/kernel.json'),
  `${JSON.stringify(
    {
      machine: { cpu: cpus()[0]?.model, cores: cpus().length, memoryGiB: totalmem() / 2 ** 30 },
      platform: `${process.platform} ${process.arch}`,
      repeats: REPEATS,
      loadAverage: loadavg(),
      report,
    },
    null,
    2,
  )}\n`,
);
