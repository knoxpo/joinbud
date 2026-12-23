/** Send what people see and do to the experiments of a JoinBud Gate server. */
import assert from 'node:assert/strict';
import { configured, createFeatures, defineFeatures } from '@joinbud/gate';
import { createMeasure } from '@joinbud/gate/measure';
import { trackExposure } from '@joinbud/gate/orchestration';

// #region setup
const definitions = defineFeatures({
  'checkout.short': { kind: 'boolean', default: false, safeDefault: false },
});
const engine = createFeatures({
  definitions,
  project: configured('shop'),
  environment: 'production',
  config: {
    schemaVersion: 1,
    revision: 1,
    project: 'shop',
    environment: 'production',
    manifestId: 'default',
    features: {
      'checkout.short': {
        ruleAssignments: [
          {
            id: 'experiment-checkout',
            rollout: {
              key: 'experiment-checkout',
              identity: 'subjectId',
              allocations: [
                { value: false, weightBps: 5_000 },
                { value: true, weightBps: 5_000 },
              ],
            },
          },
        ],
      },
    },
  },
});
const features = engine.scope({
  environment: 'production',
  subjectId: 'user-7',
  nowMs: Date.now(),
});
const url = 'https://gate.example.com/api/projects/shop/environments/production/events';
const key = 'a key of the role app-client';
// #endregion

const sent: string[] = [];
const fetch = async (_: string, { body }: RequestInit & { body: string }) => {
  sent.push(body);
  return { status: 200 };
};

// #region send
const measure = createMeasure({
  url,
  fetch: (url, init) =>
    fetch(url, { ...init, headers: { ...init.headers, authorization: `Bearer ${key}` } }),
});
// Once for each user:
const user = measure.of({ subjectId: 'user-7' });
const exposed = trackExposure(features, user.exposed);

exposed('checkout.short'); // where the checkout is shown
user.track('purchase', 49.9); // where they have paid
// #endregion

await measure.flush();
const [first] = sent.map((body) => JSON.parse(body));
assert.equal(first.exposures[0].ruleId, 'experiment-checkout');
assert.deepEqual([first.events[0].name, first.events[0].value], ['purchase', 49.9]);

// #region consent
const later = createMeasure({ url, fetch, enabled: false });
later.of({ subjectId: 'user-7' }).track('purchase'); // not recorded

later.enable(true); // they agreed
later.enable(false); // they changed their mind: what was not sent is forgotten
// #endregion

await later.flush();
assert.equal(sent.length, 1);
