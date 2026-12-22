/** Load only the implementation a feature selects, replace it safely when the decision changes, and report what was really used. */
import assert from 'node:assert/strict';
import { configured, createFeatures, defineFeatures, type FeaturePolicy } from '@joinbud/features';
import {
  activateFeature,
  type Exposure,
  featureModule,
  trackExposure,
} from '@joinbud/features/orchestration';

// #region define
const features = createFeatures({
  definitions: defineFeatures({
    'reports.chart': {
      kind: 'variant',
      variants: ['table', 'canvas'],
      default: 'table',
      safeDefault: 'table',
    },
    'reports.export': { kind: 'boolean', default: true, safeDefault: false },
  }),
  project: configured('shop'),
  environment: 'production',
});
const scope = features.scope({ environment: 'production', nowMs: Date.now() });
// #endregion

let revision = 0;
const publish = (policies: { [key: string]: FeaturePolicy }) =>
  assert.ok(
    features.apply({
      schemaVersion: 1,
      revision: ++revision,
      project: 'shop',
      environment: 'production',
      manifestId: 'default',
      features: policies,
    }).ok,
  );

// #region module
const log: string[] = [];

/** Stands for a module. A real loader is `() => import('./canvas-chart')`. */
const chartModule = (name: string) => async () => {
  log.push(`load ${name}`);
  return {
    create: () => ({
      show: () => void log.push(`show ${name}`),
      hide: () => void log.push(`hide ${name}`),
      release: () => void log.push(`release ${name}`),
    }),
  };
};

const chart = featureModule(scope, 'reports.chart', {
  variants: { table: chartModule('table'), canvas: chartModule('canvas') },
});
// #endregion

// #region load
const { name, implementation } = await chart.load();
await chart.load(); // the table's loader does not run again
// #endregion

assert.equal(name, 'table');
assert.ok(implementation);
assert.deepEqual(log.splice(0), ['load table']);

// #region failed
const exporter = featureModule(scope, 'reports.export', {
  variants: {
    on: async (): Promise<string> => {
      throw new Error('The chunk could not be fetched');
    },
    off: () => 'no export',
  },
  unavailable: () => 'no export',
  failed: () => 'export is broken, try again',
});
const exported = await exporter.load();
// #endregion

assert.equal(exported.implementation, 'export is broken, try again');
assert.ok(exported.failure instanceof Error);

// #region activate
const activation = activateFeature(
  chart,
  {
    prepare({ implementation }) {
      if (!implementation) throw new Error('No chart to show');
      return implementation.create(); // not visible yet
    },
    activate: (instance) => instance.show(),
    deactivate: (instance) => instance.hide(),
    dispose: (instance) => instance.release(),
  },
  { switch: 'immediate', onError: (error) => console.error(error) },
);
await activation.apply();
// #endregion

assert.deepEqual(log.splice(0), ['show table']);
publish({ 'reports.chart': { assign: 'canvas' } });
await activation.apply();
assert.deepEqual(log.splice(0), ['load canvas', 'hide table', 'release table', 'show canvas']);
publish({ 'reports.chart': { killSwitch: true } });
assert.equal(activation.current, undefined);
await activation.apply();
assert.deepEqual(log.splice(0), ['hide canvas', 'release canvas']);
publish({});
await activation.apply();
assert.deepEqual(log.splice(0), ['show table']);

// #region exposure
const reports: Exposure[] = [];
const exposed = trackExposure(scope, (exposure) => reports.push(exposure));

// Where the chart is really drawn, not where the feature is read:
exposed('reports.chart');
exposed('reports.chart'); // the same value, reason and rule: reported once
// #endregion

assert.deepEqual(reports, [
  { key: 'reports.chart', value: 'table', reason: 'default', revision: 3 },
]);

// #region dispose
await activation.dispose();
scope.dispose();
// #endregion

assert.deepEqual(log, ['hide table', 'release table']);
await assert.rejects(chart.load());
