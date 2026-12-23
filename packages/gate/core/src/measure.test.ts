import { expect, test } from 'bun:test';
import { createMeasure } from './measure.ts';

interface Sent {
  readonly batch: string;
  readonly exposures: readonly unknown[];
  readonly events: readonly { readonly name: string; readonly [field: string]: unknown }[];
}

function server(...statuses: number[]) {
  const sent: Sent[] = [];
  const errors: unknown[] = [];
  const measure = createMeasure({
    url: 'https://gate.example.com/events',
    intervalMs: 5,
    async fetch(_, { body }) {
      sent.push(JSON.parse(body));
      return { status: statuses.shift() ?? 200 };
    },
    onError: (error) => errors.push(error),
  });
  return { sent, errors, measure };
}
const exposure = { key: 'chat', value: true, reason: 'rule', revision: 3 } as const;

test('exposures and events of several people go together', async () => {
  const { sent, measure } = server();
  const ann = measure.of({ subjectId: 'ann', tenantId: undefined });
  ann.exposed({ ...exposure, ruleId: 'experiment-button' });
  ann.exposed(exposure); // the default is no experiment
  ann.track('bought', 12.5);
  measure.of({ anonymousId: 'visitor' }).track('visited');
  await Bun.sleep(20);
  expect(sent).toHaveLength(1);
  expect(sent[0]?.exposures).toEqual([
    {
      subjectId: 'ann',
      feature: 'chat',
      ruleId: 'experiment-button',
      value: true,
      agoMs: expect.any(Number),
    },
  ]);
  expect(sent[0]?.events).toEqual([
    { subjectId: 'ann', name: 'bought', value: 12.5, agoMs: expect.any(Number) },
    { anonymousId: 'visitor', name: 'visited', agoMs: expect.any(Number) },
  ]);
});

test('a request that failed is sent again with the same id', async () => {
  const { sent, errors, measure } = server(503);
  measure.of({ subjectId: 'ann' }).track('bought');
  await measure.flush();
  measure.of({ subjectId: 'ann' }).track('visited');
  await Bun.sleep(40);
  expect(errors).toHaveLength(1);
  expect(sent.map(({ events }) => events[0]?.name)).toEqual(['bought', 'bought', 'visited']);
  expect(sent[1]?.batch).toBe(sent[0]?.batch as string);
  expect(sent[2]?.batch).not.toBe(sent[0]?.batch as string);
  expect(sent[1]?.events[0]?.agoMs).toBeGreaterThanOrEqual(5);
});

test('a request that the server refuses is not repeated', async () => {
  const { sent, errors, measure } = server(422);
  measure.of({ subjectId: 'ann' }).track('bought');
  await Bun.sleep(40);
  expect([sent.length, errors.length]).toEqual([1, 1]);
});

test('nothing is kept or sent without consent', async () => {
  const { sent, measure } = server();
  const ann = measure.of({ subjectId: 'ann' });
  ann.track('before');
  measure.enable(false);
  ann.track('without');
  await measure.flush();
  await Bun.sleep(20);
  expect(sent).toEqual([]);
  measure.enable(true);
  ann.track('after');
  await measure.flush();
  expect(sent.map(({ events }) => events.map(({ name }) => name))).toEqual([['after']]);
});

test('many events go in several requests', async () => {
  const { sent, measure } = server();
  const ann = measure.of({ subjectId: 'ann' });
  for (let i = 0; i < 1_100; i++) ann.track('clicked');
  await measure.flush();
  expect(sent.map(({ events }) => events.length)).toEqual([500, 500, 100]);
  expect(() =>
    createMeasure({ url: '', intervalMs: 0, fetch: async () => ({ status: 200 }) }),
  ).toThrow('intervalMs');
});
