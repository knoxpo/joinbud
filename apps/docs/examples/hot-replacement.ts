/** Swap a service's implementation during development while existing callbacks keep working. */
import assert from 'node:assert/strict';
import {
  createHotRegistry,
  type HotDefinition,
  type HotReport,
  inspectRuntime,
} from '@joinbud/devtools';
import { joinbudHotDescriptors } from '@joinbud/vite/hmr';

// #region plugin
// vite.config.ts: gives every service in a .joinbud.ts module a stable descriptor ID.
// The plugin applies only to the dev server, never to production builds.
const hotPlugin = joinbudHotDescriptors();
// #endregion

// #region definition
interface Counter {
  add(): number;
}

// One version of src/counter.joinbud.ts. A matching `compatibility` string means
// the new code can take over the old state; a different one means remount.
function counterModule(compatibility: string, step: number): HotDefinition<Counter, number> {
  return {
    descriptorId: 'src/counter.joinbud.ts#Counter',
    compatibility,
    // `previous` is the state captured from the generation being replaced.
    create(previous) {
      let value = previous ?? 0;
      return {
        service: {
          add: () => {
            value += step;
            return value;
          },
        },
        capture: () => value, // hand state to the next generation
        activate() {}, // start timers or subscriptions here...
        deactivate() {}, // ...and stop them here
        dispose() {},
      };
    },
  };
}
// #endregion

// #region replace
// Development-only: create one registry per application root.
const events: HotReport[] = [];
const registry = createHotRegistry({
  application: 'counter',
  environment: 'client',
  report: (event) => events.push(event), // one diagnostic per applied generation
});

const first = registry.apply(counterModule('counter/1', 1));
const add = first.service.add; // a component kept this callback
add(); // 1

// Compatible edit: the same callback now runs the new code, with the old state.
const second = registry.apply(counterModule('counter/1', 2));
add(); // 3
second.mountKey === first.mountKey; // true: nothing to remount

// Incompatible edit: a new mount key tells you to remount the React subtree.
const third = registry.apply(counterModule('counter/2', 5));
third.mountKey === first.mountKey; // false; the old callback now throws
third.service.add(); // 5: fresh state
// #endregion

// #region inspect
// Diagnostics never include application values.
const [counter] = registry.inspect();
console.log(counter.generation, counter.status, counter.reason); // 3 'remount' ...

// Production and uninstrumented objects expose nothing.
console.log(inspectRuntime(third)); // undefined
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.equal(hotPlugin.apply, 'serve');
assert.equal(second.token, first.token);
assert.equal(second.mountKey, first.mountKey);
assert.notEqual(third.mountKey, first.mountKey);
assert.throws(add, /remount/);
assert.equal(third.service.add(), 10);
assert.equal(counter.application, 'counter');
assert.equal(counter.environment, 'client');
assert.equal(counter.descriptorId, 'src/counter.joinbud.ts#Counter');
assert.equal(counter.generation, 3);
assert.equal(counter.status, 'remount');
assert.match(counter.reason, /changed/);
assert.equal(events.length, 3);
assert.equal(inspectRuntime(second), undefined);
registry.dispose();

// The registry calls each generation's lifecycle in order.
const calls: string[] = [];
const traced = createHotRegistry({ application: 'trace', environment: 'client' });
const tracedModule = (compatibility: string): HotDefinition<Counter, number> => ({
  descriptorId: 'src/trace.joinbud.ts#Counter',
  compatibility,
  create: () => ({
    service: { add: () => 0 },
    capture: () => 0,
    activate: () => calls.push(`activate ${compatibility}`),
    deactivate: () => calls.push(`deactivate ${compatibility}`),
    dispose: () => calls.push(`dispose ${compatibility}`),
  }),
});
traced.apply(tracedModule('a'));
traced.apply(tracedModule('b'));
assert(calls.includes('activate a') && calls.includes('activate b'));
assert(calls.includes('deactivate a'));
traced.dispose();
