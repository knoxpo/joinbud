import { computed, signal } from '@joinbud/signals';

const rounds = 8,
  updates = 10000,
  samplesMs: number[] = [];
for (let round = 0; round <= rounds; round++) {
  const state = signal(0),
    double = computed(() => 2 * state());
  const start = performance.now();
  for (let n = 1; n <= updates; n++) {
    state.set(n);
    if (double() !== 2 * n) throw Error('Inconsistent snapshot');
  }
  if (round) samplesMs.push(performance.now() - start);
}
console.log(
  JSON.stringify({
    scenario: 'derived-read-after-write-v1',
    runtime: Bun.version,
    platform: process.platform,
    arch: process.arch,
    updates,
    warmups: 1,
    samplesMs,
  }),
);
