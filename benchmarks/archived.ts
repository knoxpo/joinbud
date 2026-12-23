/** Archived-input and semantic checks for datasets whose workloads cannot be rerun cheaply here
 * (Chrome, VS Code and Zed sessions, Vite size builds). Each check recomputes what the report
 * claims from its own raw rows, compares its workload against the current definition and
 * verifies recorded input hashes against the blobs of the recorded commit. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// biome-ignore lint/suspicious/noExplicitAny: archived reports are heterogeneous JSON.
type Json = Record<string, any>;
const root = resolve(import.meta.dir, '..');
const sha = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const source = (path: string) => readFileSync(resolve(root, path), 'utf8');
const hex = /^[0-9a-f]{64}$/;

/** Hash every recorded input that git tracked at `head`; at least `min` must be tracked. */
export function sameGitInputs(
  head: string,
  hashes: Record<string, string>,
  min: number,
  skip: string[] = [],
) {
  assert.match(head, /^[0-9a-f]{40}$/);
  const paths = Object.keys(hashes).filter((path) => !skip.includes(path));
  const run = Bun.spawnSync(['git', 'cat-file', '--batch'], {
    cwd: root,
    stdin: Buffer.from(paths.map((path) => `${head}:${path}\n`).join('')),
  });
  assert.equal(run.exitCode, 0, run.stderr.toString());
  const out = run.stdout;
  let offset = 0,
    tracked = 0;
  for (const path of paths) {
    const eol = out.indexOf(10, offset);
    const header = out.subarray(offset, eol).toString();
    offset = eol + 1;
    if (header.endsWith(' missing')) continue;
    const size = Number(header.split(' ')[2]);
    assert.equal(sha(out.subarray(offset, offset + size)), hashes[path], `${path} at ${head}`);
    offset += size + 1;
    tracked++;
  }
  assert(tracked >= min, `only ${tracked} recorded inputs are tracked at ${head}`);
}
function quartiles(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  const at = (p: number) => {
    const position = (sorted.length - 1) * p,
      low = Math.floor(position);
    return sorted[low] + (sorted[Math.ceil(position)] - sorted[low]) * (position - low);
  };
  return { q1: at(0.25), median: at(0.5), q3: at(0.75) };
}
/** Evaluate an object literal assigned to `name` in a current workload source. */
function literal(path: string, name: string) {
  const text = source(path).match(new RegExp(`const ${name} = (\\{[\\s\\S]*?\\n\\});`))?.[1];
  assert(text, `${name} in ${path}`);
  return Function(`return (${text});`)();
}
function ownerMemory(extended: boolean) {
  return (a: Json) => {
    const text = source('benchmarks/size/memory.ts');
    const [, sizeExt, size] = text.match(/batchSize = extended \? (\d+) : (\d+)/) ?? [];
    const [, countExt, count] = text.match(/batches = extended \? (\d+) : (\d+)/) ?? [];
    const batchSize = Number(extended ? sizeExt : size),
      batches = Number(extended ? countExt : count);
    assert.equal(a.samples.length, batches, 'batches');
    a.samples.forEach((s: Json, i: number) => {
      assert.equal(s.replacements, (i + 1) * batchSize);
      assert(s.usedBytes > 0 && s.usedBytes <= s.allocatedBytes);
      if (extended) assert.deepEqual([s.documents, s.nodes], [1, a.samples[0].nodes]);
    });
    const replaced = batchSize * batches + 1;
    for (const key of ['activated', 'stopped', 'disposed', 'intermediateCalls'])
      assert.equal(a.final[key], replaced, `final.${key}`);
    assert.equal(a.final.lazyActivated, 0);
    assert.deepEqual(a.otherRoot, {
      activated: 1,
      stopped: 0,
      disposed: 0,
      lazyActivated: 0,
      intermediateCalls: 1,
    });
    if (extended) {
      assert.equal(
        a.method,
        a.method.replace(/\d+ batches of \d+/, `${batches} batches of ${batchSize}`),
      );
      const changes = a.largestHeapSnapshotGroupIncreases.map((g: Json) => g.bytesChange);
      assert.deepEqual(
        changes,
        changes.toSorted((x: number, y: number) => y - x),
      );
    }
    for (const [file, digest] of Object.entries(a.inputs)) {
      assert.match(file, /^assets\/.+\.js$/);
      assert.match(digest as string, hex);
    }
  };
}
/** Zed records: `observed` mirrors scripts/zed-test.ts. */
const observed = (events: Json[], server: string, method: string, test = (_: Json) => true) =>
  events.some((e) => e.server === server && e.method === method && test(e));
function zedDiagnostics(events: Json[], control: boolean) {
  const servers = control ? ['biome', 'vtsls'] : ['joinbud', 'biome', 'vtsls'];
  if (!control)
    assert(observed(events, 'joinbud', 'diagnostics', (e) => e.rules?.includes('JB-ROUTE-001')));
  assert(observed(events, 'vtsls', 'diagnostics', (e) => e.rules?.includes('2322')));
  assert(
    observed(events, 'biome', 'diagnostics', (e) =>
      e.rules?.includes('lint/suspicious/noDebugger'),
    ),
  );
  assert.equal(observed(events, 'joinbud', 'spawn'), !control);
  for (const server of servers)
    assert(
      observed(events, server, 'initialize', (e) => e.synthetic === true),
      server,
    );
}
function zedHover(mode: 'control' | 'enabled') {
  return (a: Json) => {
    assert.equal(a.mode, mode);
    assert.equal(a.host, 'Zed 1.32.0 – /Applications/Zed.app');
    assert.match(a.hover, hex);
    assert.match(a.tokens, hex);
    assert.equal(a.joinbudHover, false);
    assert.equal(observed(a.events, 'joinbud', 'spawn'), mode === 'enabled');
    const last = (method: string) =>
      a.events.findLast((e: Json) => e.server === 'vtsls' && e.method === method)?.digest;
    assert.equal(last('hovered'), a.hover);
    assert.equal(last('tokens'), a.tokens);
    if (mode === 'enabled') {
      const control = JSON.parse(source('benchmarks/iteration-1.L4/zed-hover-control.json'));
      assert.equal(a.hover, control.hover, 'TypeScript hover unchanged by Joinbud');
      assert.equal(a.tokens, control.tokens, 'TypeScript highlighting unchanged by Joinbud');
    }
  };
}
function zedMeasure(mode: 'control' | 'enabled') {
  return (a: Json) => {
    assert.equal(a.mode, mode);
    assert.equal(a.host, 'Zed 1.32.0 – /Applications/Zed.app');
    const control = mode === 'control',
      events = a.events;
    zedDiagnostics(events, control);
    const completions = events.filter(
      (e: Json) =>
        e.server === 'vtsls' && e.method === 'completed' && e.labels?.includes('quantity'),
    );
    assert(completions.length >= 30, 'ordinary completions');
    assert(observed(events, 'vtsls', 'renamed', (e) => e.edits === 2));
    assert(!observed(events, 'joinbud', 'textDocument/rename'));
    for (const server of control ? ['biome', 'vtsls'] : ['joinbud', 'biome', 'vtsls'])
      assert(observed(events, server, 'textDocument/didChange', (e) => (e.version ?? 0) >= 60));
    const spawned = events.filter((e: Json) => e.method === 'spawn').map((e: Json) => e.pid);
    for (const rows of [a.ready, a.end]) {
      assert.equal(rows[0].server, 'zed');
      for (const pid of spawned) assert(rows.some((r: Json) => r.pid === pid));
      for (const r of rows) assert(r.rssKiB > 0 && r.cpuTime);
    }
  };
}
function nativeEditor(sessions: number, full: boolean) {
  return (a: Json) => {
    assert.deepEqual([a.platform, a.arch], ['darwin', 'arm64']);
    assert(a.sourceSha256['benchmarks/editor.mjs']);
    sameGitInputs(a.sourceHead, a.sourceSha256, Object.keys(a.sourceSha256).length);
    for (const key of ['binarySha256', 'routeGeneration']) assert.match(a[key], hex);
    const builds = a.completedEnvironmentBuilds;
    assert.equal(a.runtimeBuildGeneration, builds.client ?? builds.ssr);
    assert.equal(a.samples.length, sessions);
    for (const s of a.samples) {
      assert.equal(s.edits.length, 30);
      assert(s.readyMs > 0 && s.indexMs > 0);
    }
    if (!full) return;
    // Recompute the published p95 metrics from the raw session rows (benchmarks/editor.mjs).
    const p95 = (values: number[]) =>
      values.toSorted((x, y) => x - y)[Math.ceil(values.length * 0.95) - 1];
    const edits = a.samples.flatMap((s: Json) => s.edits);
    const expected = {
      readyMs: p95(a.samples.map((s: Json) => s.readyMs)),
      indexMs: p95(a.samples.map((s: Json) => s.indexMs)),
      ...Object.fromEntries(
        ['editMs', 'completionMs', 'hoverMs', 'settleMs'].map((key) => [
          key,
          p95(edits.map((e: Json) => e[key])),
        ]),
      ),
      cancelled: edits.filter((e: Json) => e.cancelled).length,
      peakSampleKiB: Math.max(
        ...a.samples.flatMap((s: Json) => [s.indexed.rssKiB, s.active.rssKiB, s.idleEnd.rssKiB]),
      ),
      idleSeconds: a.samples.reduce(
        (n: number, s: Json) => n + s.idleEnd.cpuSeconds - s.idleStart.cpuSeconds,
        0,
      ),
    };
    assert.deepEqual(a.metrics, expected, 'metrics');
  };
}
/** `node benchmarks/editor.mjs --churn`: recompute boundedness and lifecycle cleanup from raw rows. */
function nativeChurn(a: Json) {
  assert.deepEqual([a.platform, a.arch], ['darwin', 'arm64']);
  assert.equal(a.binary, 'target/release/joinbud');
  for (const digest of [a.binarySha256, ...Object.values(a.generatedSha256)])
    assert.match(digest as string, hex);
  for (const path of a.dirtyInputs) assert(path in a.sourceSha256, path);
  const paths = Object.keys(a.sourceSha256);
  sameGitInputs(a.sourceHead, a.sourceSha256, paths.length - a.dirtyInputs.length, a.dirtyInputs);
  // The workload and bounds are the current `--churn` definition.
  const text = source('benchmarks/editor.mjs');
  const [, warmup, cycles, launches, retained] =
    text
      .match(/const warmup = (\d+),\s*cycles = (\d+),\s*launches = (\d+),\s*retained = (\d+);/)
      ?.map(Number) ?? [];
  assert.deepEqual(
    [a.warmup, a.cycles.length, a.launches.length, a.retained.length],
    [warmup, warmup + cycles, launches, retained],
    'workload',
  );
  const bounds = Object.entries(a.bounds)
    .map(([key, value]) => `${key}: ${value}`)
    .join(', ');
  assert(text.includes(`const bounds = { ${bounds} };`), 'current bounds');
  a.cycles.forEach((r: Json, i: number) => {
    assert.deepEqual([r.cycle, r.warmup], [i, i < warmup]);
    assert(r.rssKiB > 0 && r.cycleMs > 0);
  });
  a.retained.forEach((r: Json, i: number) => {
    assert.equal(r.cycle, i);
  });
  for (const s of [a.session, a.retainedSession]) assert.equal(s.exitCode, 0);
  assert.equal(a.session.folders, 2 * a.cycles.length);
  assert.equal(a.retainedSession.folders, 2 * a.retained.length);
  a.launches.forEach((l: Json, i: number) => {
    assert.deepEqual([l.launch, l.exitCode, l.signal, l.remaining], [i, 0, null, 0], `launch ${i}`);
    assert.equal(l.harnessChildren, a.metrics.harnessChildrenBaseline);
  });
  // Recompute the published metrics with the same arithmetic as benchmarks/editor.mjs.
  const measured = a.cycles.filter((r: Json) => !r.warmup);
  const warm = a.cycles[warmup - 1],
    last = a.cycles.at(-1);
  const mean = (v: number[]) => v.reduce((x, y) => x + y, 0) / v.length;
  const slope = (points: Json[]) => {
    const xs = points.map((r) => r.cycle),
      ys = points.map((r) => r.rssKiB);
    const mx = mean(xs),
      my = mean(ys);
    return (
      xs.reduce((n, x, k) => n + (x - mx) * (ys[k] - my), 0) /
      xs.reduce((n, x) => n + (x - mx) ** 2, 0)
    );
  };
  const rows = [...a.cycles, ...a.retained];
  const sessions = [a.session, a.retainedSession];
  const expected = {
    warmRssKiB: warm.rssKiB,
    finalRssKiB: last.rssKiB,
    peakRssKiB: Math.max(...a.cycles.map((r: Json) => r.rssKiB)),
    rssGrowthKiB: last.rssKiB - warm.rssKiB,
    rssSlopeKiBPerCycle: slope(measured),
    controlGrowthKiB: a.retained.at(-1).rssKiB - a.retained[0].rssKiB,
    controlSlopeKiBPerCycle: slope(a.retained),
    threads: [...new Set(rows.map((r: Json) => r.threads))].sort((x, y) => x - y),
    childProcesses: Math.max(...rows.map((r: Json) => r.children)),
    maxExitMs: Math.max(...sessions.map((s) => s.exitMs), ...a.launches.map((l: Json) => l.exitMs)),
    maxShutdownMs: Math.max(
      ...sessions.map((s) => s.shutdownMs),
      ...a.launches.map((l: Json) => l.shutdownMs),
    ),
    cleanExits: a.launches.filter((l: Json) => l.exitCode === 0 && l.signal === null).length + 2,
    inFlightCancelled: a.launches.filter((l: Json) => l.inFlightCancelled).length,
    harnessChildrenBaseline: a.metrics.harnessChildrenBaseline,
    harnessChildrenAfter: Math.max(...a.launches.map((l: Json) => l.harnessChildren)),
    orphans: a.metrics.orphans,
  };
  assert.deepEqual(a.metrics, expected, 'metrics');
  const m = a.metrics,
    b = a.bounds;
  assert(m.rssGrowthKiB <= b.rssGrowthKiB, 'RSS growth after warm-up');
  assert(m.rssSlopeKiBPerCycle <= b.rssSlopeKiBPerCycle, 'RSS slope');
  assert(m.controlSlopeKiBPerCycle >= 2 * b.rssSlopeKiBPerCycle, 'control sensitivity');
  assert.equal(m.threads.length, 1, 'thread count changed');
  assert.equal(m.childProcesses, 0);
  assert(m.maxExitMs <= b.exitMs && m.maxShutdownMs <= b.shutdownMs);
  assert.equal(m.cleanExits, launches + 2);
  assert.equal(m.harnessChildrenAfter, m.harnessChildrenBaseline);
  assert.equal(m.orphans, 0);
}
function vscodeSession(refactor: boolean) {
  return (a: Json) => {
    const host = source('editors/vscode/test/host.cjs');
    for (const key of ['mixedWorkspaceAndRestart', 'routeRefactorAndNavigation'])
      assert(host.includes(`${key}:`), key);
    assert.equal(a.mixedWorkspaceAndRestart, true);
    if (refactor) assert.equal(a.routeRefactorAndNavigation, true);
    assert.equal(a.server, 'joinbud');
    assert.equal(a.unsavedVersion, 2);
    assert(a.imports.includes('@joinbud/router'));
    assert.deepEqual(a.diagnostics, ['ts', 'biome']);
    assert(a.formattingEdits > 0);
    assert.equal(a.renameEdits, 2);
    assert(a.native.rssKiB > 0 && a.samples.length > 0);
  };
}

// Delta's results (benchmarks/delta) keep every raw sample; benchmarks/delta/report.ts derives the
// published medians from them. These checks hold each file to the shape that report reads.
const measured = (values: unknown, count?: number) => {
  assert(Array.isArray(values) && values.length > 0);
  if (count !== undefined) assert.equal(values.length, count);
  assert(values.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0));
};
const deltaTimings = (a: Json, groups: Json[]) => {
  assert(a.runs >= 5 && a.warmup >= 1);
  for (const group of groups) {
    assert(Object.keys(group).length > 0);
    for (const value of Object.values(group))
      if (Array.isArray(value)) measured(value, a.runs);
      else for (const series of Object.values(value as Json)) measured(series, a.runs);
  }
};
const deltaAggregate = (a: Json) => {
  assert.deepEqual(Object.keys(a.samples), ['1000', '10000', '100000']);
  deltaTimings(a, [a.samples, a.collectionSamples]);
};
const deltaTanstack = (a: Json) => {
  assert.match(a.tanstackDb, /^\d+\.\d+\.\d+/);
  deltaTimings(a, [a.samples]);
};
const deltaMemory = (a: Json) => {
  assert.equal(a.rows, 100_000);
  assert(Object.values(a.bytesPerRow).every((v) => Number.isInteger(v) && (v as number) >= 0));
};
const deltaHydration = (rows: number) => (a: Json) => {
  assert.equal(a.rows, rows);
  for (const phase of ['build', 'ssr', 'hydration']) {
    assert.deepEqual(Object.keys(a[phase]).sort(), [
      'delta-row',
      'delta-snapshot',
      'floor',
      'plain',
    ]);
    for (const series of Object.values(a[phase])) measured(series);
  }
};

export const archivedChecks: Record<string, (archived: Json) => void> = {
  'benchmarks/gate/results/evaluate.json': (a) => {
    assert(a.rounds >= 20 && a.features === 1_000);
    const at = (values: number[], q: number) =>
      values.toSorted((x, y) => x - y)[Math.floor(q * (values.length - 1))];
    assert.deepEqual(Object.keys(a.samples), ['naive', 'cached', 'uncached', 'compile', 'apply']);
    for (const [name, values] of Object.entries(a.samples) as [string, number[]][]) {
      measured(values, a.rounds);
      assert.deepEqual(a.summary[name], { median: at(values, 0.5), p95: at(values, 0.95) });
    }
    // The provisional budgets of PRD 17.2, in nanoseconds.
    assert(a.summary.cached.median <= 1_000);
    assert(a.summary.uncached.p95 <= 50_000);
    assert(a.summary.compile.p95 <= 100_000_000);
    assert.equal(a.cachedToNaive, a.summary.cached.median / a.summary.naive.median);
  },
  'benchmarks/gate/results/contenders.json': (a) => {
    const names = ['flagsmith', 'gate', 'growthbook', 'launchdarkly', 'unleash'];
    const { processes, rounds } = a.scenario;
    assert(processes >= 3 && rounds >= 20);
    assert.deepEqual(Object.keys(a.versions).sort(), names);
    assert.deepEqual(Object.keys(a.samples), ['node', 'bun']);
    const at = (values: number[], q: number) =>
      values.toSorted((x, y) => x - y)[Math.floor(q * (values.length - 1))];
    for (const [runtime, works] of Object.entries(a.samples) as [string, Json][]) {
      assert.equal(Object.keys(works).length, 7);
      for (const [work, byName] of Object.entries(works) as [string, Json][]) {
        assert.deepEqual(Object.keys(byName).sort(), names);
        for (const [name, runs] of Object.entries(byName) as [string, number[][]][]) {
          assert.equal(runs.length, processes);
          for (const run of runs) measured(run, rounds);
          const all = runs.flat();
          assert.deepEqual(a.summary[runtime][work][name], {
            p5: at(all, 0.05),
            median: at(all, 0.5),
            p95: at(all, 0.95),
          });
        }
      }
    }
    // Recorded on a branch whose commits may be rewritten, so the commit itself is not required.
    assert.match(a.source.gitHead, /^[0-9a-f]{40}$/);
    assert(Object.values(a.source.sourceSha256).every((v) => hex.test(v as string)));
  },
  'benchmarks/gate/results/size.json': (a) => {
    assert.equal(a.packages.length, 4);
    for (const { decides, raw, gzip } of Object.values(a.rows) as Json[])
      assert(['client', 'server'].includes(decides) && raw > gzip && gzip > 0);
  },
  'benchmarks/delta/results/aggregate-bun.json': deltaAggregate,
  'benchmarks/delta/results/aggregate-node.json': deltaAggregate,
  'benchmarks/delta/results/tanstack-bun.json': deltaTanstack,
  'benchmarks/delta/results/tanstack-node.json': deltaTanstack,
  'benchmarks/delta/results/memory-bun.json': deltaMemory,
  'benchmarks/delta/results/memory-node.json': deltaMemory,
  'benchmarks/delta/results/hydration-1000.json': deltaHydration(1000),
  'benchmarks/delta/results/hydration-10000.json': deltaHydration(10_000),
  'benchmarks/delta/results/kernel.json': (a) => {
    assert(a.repeats >= 3);
    assert.deepEqual(Object.keys(a.report).sort(), ['bun', 'node']);
    for (const { ratios } of Object.values(a.report) as Json[])
      for (const row of Object.values(ratios) as Json[])
        assert(Object.values(row).every((v) => typeof v === 'number' && v > 0));
  },
  'benchmarks/delta/results/size.json': (a) => {
    for (const { raw, gzip, brotli, budget } of Object.values(a.rows) as Json[])
      assert(raw > gzip && gzip > brotli && brotli > 0 && budget > 0);
    // The scalar entry is the one held to the budget.
    assert(a.rows.scalar.gzip <= a.rows.scalar.budget);
  },
  'benchmarks/delta/results/startup.json': (a) => {
    for (const runtime of Object.values(a.importMs) as Json[])
      assert(Object.values(runtime).every((v) => typeof v === 'number' && v > 0));
    assert(Object.values(a.resourceChurnMicroseconds).every((v) => (v as number) > 0));
  },
  'benchmarks/delta/results/ui.json': (a) => {
    assert(a.reactProduction && a.updates > 0);
    for (const runs of Object.values(a.raw) as Json[][]) {
      assert(runs.length > 0);
      for (const run of runs) {
        assert(run.mountMs >= 0 && run.p50 <= run.p95 && run.p95 <= run.p99);
        assert(Number.isInteger(run.componentsRenderedPerUpdate));
      }
    }
  },
  // B-DESKTOP opens app windows, so it is not rerun here: recompute summaries from raw launches.
  'benchmarks/desktop/macos-arm64.json': (a) => {
    assert.equal(a.scenarioSha256, sha(JSON.stringify(a.scenario)));
    assert.deepEqual(a.source.dirtyInputs, []);
    sameGitInputs(
      a.source.gitHead,
      a.source.sourceSha256,
      Object.keys(a.source.sourceSha256).length,
    );
    const { rounds, clicks } = a.scenario;
    const variants = Object.keys(a.summaries);
    assert(rounds >= 10 && clicks === 100);
    assert.equal(a.raw.length, rounds * variants.length);
    for (const v of variants) {
      const rows = a.raw.filter((row: Json) => row.variant === v);
      assert.equal(rows.length, rounds);
      assert(rows.every((r: Json) => r.paintMs > 0 && r.clickedMs > r.paintMs));
      const s = a.summaries[v];
      assert.equal(s.sizeBytes, a.sizes[v].bytes);
      assert.deepEqual(s.paintMs, quartiles(rows.map((r: Json) => r.paintMs)), `${v} paint`);
      for (const phase of ['idle', 'clicked'])
        for (const unit of ['footprint', 'rss'])
          assert.deepEqual(
            s[`${phase}${unit === 'rss' ? 'Rss' : 'Footprint'}Bytes`],
            quartiles(rows.map((r: Json) => r[phase][`${unit}Bytes`])),
            `${v} ${phase} ${unit}`,
          );
    }
  },
  'benchmarks/iteration-2.7/compute.json': (a) => {
    assert.equal(a.scenarioSha256, sha(JSON.stringify(a.scenario)));
    assert.deepEqual(a.source.dirtyInputs, []);
    sameGitInputs(a.source.gitHead, a.source.sourceSha256, 6);
    const { rounds, workloads, backends } = a.scenario;
    // PRD 19: at least 30 paired observations, every workload on every backend in each round.
    assert(rounds >= 30);
    assert.equal(a.raw.length, rounds * workloads.length * backends.length);
    for (let round = 1; round <= rounds; round++)
      for (const { name } of workloads)
        assert.deepEqual(
          a.raw
            .filter((row: Json) => row.round === round && row.workload === name)
            .map((row: Json) => row.backend)
            .sort(),
          backends.toSorted(),
        );
    assert(a.raw.every((row: Json) => row.perCallUs > 0));
    // Every backend returned the same value for a workload; the report records it once.
    const outputs = Object.fromEntries(a.summaries.map((s: Json) => [s.workload, s.output]));
    assert.equal(a.outputSha256, sha(JSON.stringify(outputs)));
    assert.equal(outputs['spin-2000000'], '"11975828925399500738n"');
    // The worker's queue and disposal: every sample present and positive.
    for (const values of Object.values(a.lifecycleRaw) as number[][]) {
      assert.equal(values.length, a.scenario.lifecycleSamples);
      assert(values.every((value) => value > 0));
    }
  },
  // Loop averages from page clocks: no raw rows to recompute, so only the shape is checked.
  'benchmarks/iteration-2.7/compute-browser.json': (a) => {
    assert.equal(a.scenario, 'b-compute-browser/1');
    const runs = ['chromium', 'firefox', 'webkit'].flatMap((e) => [`${e} vite`, `${e} bun`]);
    assert.deepEqual(Object.keys(a.results).sort(), runs.sort());
    for (const run of Object.values(a.results) as Json[]) {
      assert.equal(typeof run.version, 'string');
      const { version: _, ...timings } = run;
      assert.equal(Object.keys(timings).length, 7);
      assert(Object.values(timings).every((value) => (value as number) > 0));
    }
  },
  'benchmarks/iteration-1.0/react-baseline.json': (a) => {
    assert.deepEqual(a.scenario, literal('scripts/browser.ts', 'scenario'), 'current scenario');
    assert.equal(a.inputSha256, sha(JSON.stringify(a.scenario)));
    assert.deepEqual(a.source.changedInputs, []);
    sameGitInputs(a.source.gitHead, a.source.inputs, Object.keys(a.source.inputs).length);
    const { pairs, clicks, initial, warmupClicks } = a.scenario;
    const variants = ['Local', 'Store'];
    const finalText = variants.map((v) => `${v} count ${initial + warmupClicks + clicks}`);
    assert.equal(a.outputSha256, sha(JSON.stringify(finalText)), 'final button text');
    assert.equal(a.raw.length, pairs);
    a.raw.forEach((row: Json, i: number) => {
      assert.equal(row.pair, i + 1);
      assert.deepEqual(row.order, i % 2 === 0 ? variants : variants.toReversed());
      for (const v of variants) assert.equal(row.samplesMs[v].length, clicks);
    });
    for (const v of variants)
      assert.deepEqual(
        a.summaryMs[v],
        quartiles(a.raw.map((row: Json) => quartiles(row.samplesMs[v]).median)),
        `${v} summary`,
      );
  },
  'benchmarks/iteration-1.9/hmr-retention.json': (a) => {
    assert(source('scripts/cli-consumer.ts').includes(`'${a.scenario}'`), 'current scenario');
    assert.equal(a.retained.length, 11);
    a.retained.forEach((r: Json, i: number) => {
      assert.deepEqual([r.updates, r.disposed, r.active], [10 * i, 10 * i + 2, 1]);
      assert(r.usedBytes > 0);
    });
    assert.deepEqual(Object.keys(a.samplesMs).sort(), [
      'compatible',
      'component',
      'css',
      'diagnostic',
      'remount',
    ]);
    for (const ms of Object.values(a.samplesMs)) assert((ms as number) > 0);
  },
  'benchmarks/iteration-1.9/owner-memory.json': ownerMemory(false),
  'benchmarks/iteration-1.9/owner-memory-extended.json': ownerMemory(true),
  'benchmarks/iteration-1.9/size.json': (a) => {
    const run = source('benchmarks/size/run.ts');
    assert(a.method && run.includes(a.method), 'current method');
    assert.equal(a.results.length, 3);
    for (const r of a.results) {
      assert(run.includes(`name: '${r.name}'`) && run.includes(`entry: '${r.entry}'`), r.name);
      assert(existsSync(resolve(root, r.entry)), r.entry);
      for (const build of [r.external, r.bundled]) {
        assert.equal(
          build.bytes,
          build.files.reduce((n: number, f: Json) => n + f.bytes, 0),
        );
        assert.equal(
          build.gzip,
          build.files.reduce((n: number, f: Json) => n + f.gzip, 0),
        );
        for (const f of build.files) assert(f.gzip > 0 && f.gzip < f.bytes && hex.test(f.sha256));
      }
      assert.deepEqual(r.external.packages, []);
      // A subpath such as @joinbud/react/router is measured as its package, as in size/run.ts.
      assert.deepEqual(
        r.bundled.packages,
        r.included.map((p: string) => p.split('/').slice(0, 2).join('/')).toSorted(),
      );
      assert.equal(r.increment, r.bundled.gzip - r.external.gzip);
      assert.equal(
        r.withinBudget,
        r.budgetKiB === undefined ? null : r.increment <= r.budgetKiB * 1024,
      );
    }
  },
  'benchmarks/iteration-1.L4/native.json': nativeEditor(6, false),
  'benchmarks/iteration-1.L4/native-review.json': nativeEditor(30, true),
  'benchmarks/iteration-1.L4/native-churn.json': nativeChurn,
  'benchmarks/iteration-1.L4/vscode.json': (a) => {
    assert.equal(a.order.length, 8);
    assert.equal(a.order.filter(Boolean).length, 4);
    assert.equal(a.results.length, a.order.length);
    a.results.forEach((r: Json, i: number) => {
      const enabled = a.order[i];
      assert.equal(r.server, enabled ? 'joinbud' : null, `launch ${i}`);
      assert.equal(r.unsavedVersion, enabled ? 2 : null);
      assert.equal(r.imports.includes('@joinbud/router'), enabled);
      assert.deepEqual(r.diagnostics, ['ts', 'biome']);
      assert.equal(r.samples.length, 30);
    });
  },
  'benchmarks/iteration-1.L4/vscode-mixed.json': vscodeSession(false),
  'benchmarks/iteration-1.L4/vscode-refactor.json': vscodeSession(true),
  'benchmarks/iteration-1.L4/zed-diagnostics.json': (a) => {
    assert.deepEqual(a.checks, {
      diagnostics: 'passed',
      completion: 'unverified',
      unsavedEdit: 'unverified',
      formatting: 'unverified',
    });
    zedDiagnostics(a.events, false);
  },
  'benchmarks/iteration-1.L4/zed-interactive.json': (a) => {
    for (const status of Object.values(a.checks)) assert.equal(status, 'passed');
    zedDiagnostics(a.events, false);
    assert(observed(a.events, 'vtsls', 'completed', (e) => e.labels?.includes('quantity')));
    for (const server of ['joinbud', 'vtsls', 'biome'])
      assert(observed(a.events, server, 'textDocument/didChange'), server);
    assert(observed(a.events, 'biome', 'formatted', (e) => e.edits > 0));
    assert(!observed(a.events, 'joinbud', 'textDocument/formatting'));
  },
  'benchmarks/iteration-1.L4/zed-launches.json': (a) => {
    sameGitInputs(a.head, a.hashes, 10);
    assert.equal(a.runs.length, 60);
    a.runs.forEach((run: Json, i: number) => {
      const pair = Math.floor(i / 2);
      const order = pair % 2 ? ['enabled', 'control'] : ['control', 'enabled'];
      assert.deepEqual([run.pair, run.mode], [pair, order[i % 2]], `run ${i}`);
      const control = run.mode === 'control';
      zedDiagnostics(run.events, control);
      // readyMs is the latest first non-empty diagnostic report among the observed servers.
      const first = (server: string) =>
        run.events.find(
          (e: Json) => e.server === server && e.method === 'diagnostics' && e.rules.length,
        )?.atMs;
      const ready = Math.max(first('biome'), first('vtsls'), control ? 0 : first('joinbud'));
      assert.equal(run.readyMs, ready);
      assert.equal(run.exited, run.end.length);
    });
  },
  'benchmarks/iteration-1.L4/zed-measure-control.json': zedMeasure('control'),
  'benchmarks/iteration-1.L4/zed-measure-enabled.json': zedMeasure('enabled'),
  'benchmarks/iteration-1.L4/zed-mixed-restart.json': (a) => {
    assert.equal(a.sessions.length, 2);
    const pids = new Set<number>();
    for (const session of a.sessions) {
      assert.equal(session.checks.unrelatedWorkspace, 'passed');
      zedDiagnostics(session.events, false);
      const spawns = session.events.filter((e: Json) => e.method === 'spawn');
      for (const server of ['joinbud', 'biome', 'vtsls'])
        assert.equal(spawns.filter((e: Json) => e.server === server).length, 2, server);
      for (const { pid } of spawns) {
        assert(pid && !pids.has(pid));
        pids.add(pid);
      }
    }
    assert.equal(a.exited, pids.size);
  },
  // The earlier `--refactor --restart` revision: a manual restart from the language server menu.
  // A-90: equal vtsls hover and semantic-token digests with Joinbud off and on, no Joinbud hover.
  'benchmarks/iteration-1.L4/zed-hover-control.json': zedHover('control'),
  'benchmarks/iteration-1.L4/zed-hover-enabled.json': zedHover('enabled'),
  // A-91: Joinbud route-ID completion and go-to-definition in the real Zed host.
  'benchmarks/iteration-1.L4/zed-navigate.json': (a) => {
    assert.equal(a.host, 'Zed 1.32.0 – /Applications/Zed.app');
    assert(
      observed(a.events, 'joinbud', 'completed', (e) =>
        ['invoice', 'home'].every((id) => e.labels?.includes(id)),
      ),
    );
    assert(
      observed(a.events, 'joinbud', 'defined', (e) =>
        e.targets?.some(
          (t: Json) => t.uri?.endsWith('/joinbud-zed-verification.ts') && t.line === 1,
        ),
      ),
    );
  },
  'benchmarks/iteration-1.L4/zed-refactor-restart.json': (a) => {
    assert.equal(a.host, 'Zed 1.32.0 – /Applications/Zed.app');
    assert.equal(a.savedReferences, 2);
    const { original, replacement, events } = a;
    assert(original && replacement && original !== replacement);
    assert(
      observed(events, 'joinbud', 'resolvedRefactor', (e) => e.pid === original && e.edits === 2),
    );
    for (const server of ['joinbud', 'vtsls', 'biome'])
      assert(observed(events, server, 'textDocument/didChange'), server);
    for (const method of ['spawn', 'textDocument/didOpen'])
      assert(
        observed(events, 'joinbud', method, (e) => e.pid === replacement),
        method,
      );
    assert(observed(events, 'joinbud', 'initialize', (e) => e.pid === replacement && e.synthetic));
    assert(
      observed(events, 'joinbud', 'diagnostics', (e) => e.pid === replacement && !e.rules?.length),
    );
  },
};
