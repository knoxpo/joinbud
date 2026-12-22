/**
 * Evaluation latency beside a naive evaluator that does the same rule work without a cache,
 * a decision object or a trace. The ratio is comparable between machines; absolute numbers are not.
 * Run: bun benchmarks/features/evaluate.ts [--record]
 */
import { cpus } from 'node:os';
import { configured, createFeatures, defineFeatures } from '../../packages/features/src/index.ts';

const count = 1_000;
const define = () =>
  defineFeatures(
    Object.fromEntries(
      Array.from({ length: count }, (_, i) => [
        `f${i}`,
        { kind: 'boolean' as const, default: false, safeDefault: false },
      ]),
    ),
    { attributes: { plan: 'string' } },
  );
const definitions = define();
// Ten ordered rules of which only the last one matches, as PRD 17.2 specifies.
const rules = Array.from({ length: 10 }, (_, i) => ({
  id: `r${i}`,
  if: { attribute: 'plan', op: 'eq', value: i === 9 ? 'pro' : `plan${i}` },
  value: i === 9,
}));
const config = (revision: number, flipped = -1) => ({
  schemaVersion: 1,
  revision,
  project: 'bench',
  environment: 'production',
  manifestId: 'default',
  features: Object.fromEntries(
    Array.from({ length: count }, (_, i) => [
      `f${i}`,
      i === flipped ? { killSwitch: true } : { ruleAssignments: rules },
    ]),
  ),
});
const engine = createFeatures({
  definitions,
  project: configured('bench'),
  environment: 'production',
  config: config(1),
});
const context = { environment: 'production', nowMs: 0, attributes: { plan: 'pro' } };
const keys = Array.from({ length: count }, (_, i) => `f${i}`);
let sink = 0;

const rounds = 40;
/** Nanoseconds per operation in every round, after a warm-up. */
function measure(operations: number, run: () => void) {
  for (let i = 0; i < 20; i++) run();
  return Array.from({ length: rounds }, () => {
    const start = Bun.nanoseconds();
    run();
    return (Bun.nanoseconds() - start) / operations;
  });
}

const naivePolicies = new Map(Object.entries(config(1).features));
const naive = (key: string) => {
  const policy = naivePolicies.get(key) as { ruleAssignments: typeof rules };
  for (const rule of policy.ruleAssignments)
    if (context.attributes[rule.if.attribute as 'plan'] === rule.if.value) return rule.value;
  return false;
};
const warm = engine.scope(context);
let revision = 1;
const subscribed = engine.scope(context);
for (const key of keys) subscribed.subscribe(key, () => sink++);

const samples = {
  naive: measure(count * 100, () => {
    for (let n = 0; n < 100; n++) for (const key of keys) sink += naive(key) ? 1 : 0;
  }),
  cached: measure(count * 100, () => {
    for (let n = 0; n < 100; n++) for (const key of keys) sink += warm.isEnabled(key) ? 1 : 0;
  }),
  uncached: measure(count * 4, () => {
    for (let n = 0; n < 4; n++) {
      const scope = engine.scope(context);
      for (const key of keys) sink += scope.isEnabled(key) ? 1 : 0;
    }
  }),
  /** Validate and index 1,000 definitions and 10,000 rules from nothing. */
  compile: measure(1, () => {
    createFeatures({
      definitions: define(),
      project: configured('bench'),
      environment: 'production',
      config: config(1),
    });
  }),
  /** Validate and commit 1,000 policies of which one changed, with 1,000 subscriptions. */
  apply: measure(1, () => {
    revision++;
    engine.apply(config(revision, revision % 2 ? 7 : -1));
  }),
};
const quantile = (values: number[], q: number) =>
  values.toSorted((a, b) => a - b)[Math.floor(q * (values.length - 1))];
const summary = Object.fromEntries(
  Object.entries(samples).map(([name, values]) => [
    name,
    { median: quantile(values, 0.5), p95: quantile(values, 0.95) },
  ]),
);
const report = {
  format: 'joinbud-features-evaluate',
  version: 1,
  features: count,
  rounds,
  runtime: `bun ${Bun.version}`,
  machine: `${process.platform} ${process.arch} ${cpus()[0].model}`,
  unit: 'ns/op',
  summary,
  cachedToNaive: summary.cached.median / summary.naive.median,
  samples,
};
if (sink < 0) throw new Error('unreachable');
if (process.argv.includes('--record'))
  await Bun.write(
    new URL('./results/evaluate.json', import.meta.url),
    `${JSON.stringify(report, null, 2)}\n`,
  );
for (const [name, { median, p95 }] of Object.entries(summary))
  console.log(`${name.padEnd(9)} median ${median.toFixed(1)} ns  p95 ${p95.toFixed(1)} ns`);
console.log(`cached / naive ${report.cachedToNaive.toFixed(2)}`);
