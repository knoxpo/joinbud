/** Replace a committed service while a consumer retains its original callback. */
import assert from 'node:assert/strict';
import {
  createHotRegistry,
  type HotDefinition,
  type HotGeneration,
  type HotHandle,
  type HotRegistry,
  type HotRegistryOptions,
  type HotReport,
} from '@joinbud/devtools';
import { joinbudHotDescriptors } from '@joinbud/vite/hmr';

assert.equal(joinbudHotDescriptors().apply, 'serve');
const events: HotReport[] = [];
const options: HotRegistryOptions = {
  application: 'counter',
  environment: 'client',
  report: (event) => events.push(event),
};
const registry: HotRegistry = createHotRegistry(options);
interface Counter {
  add(): number;
}
function counter(version: string, step: number): HotDefinition<Counter, number> {
  return {
    descriptorId: 'src/counter.joinbud.ts#Counter',
    compatibility: version,
    create(previous): HotGeneration<Counter, number> {
      let value = previous ?? 0,
        active = false;
      return {
        service: {
          add() {
            assert(active);
            value += step;
            return value;
          },
        },
        capture() {
          return value;
        },
        activate() {
          active = true;
        },
        deactivate() {
          active = false;
        },
        dispose() {
          active = false;
        },
      };
    },
  };
}
const first: HotHandle<Counter> = registry.apply(counter('counter/1', 1));
const add = first.service.add;
assert.equal(add(), 1);
const next = registry.apply(counter('counter/1', 2));
assert.equal(next.token, first.token);
assert.equal(next.mountKey, first.mountKey);
assert.equal(add(), 3);
const fresh = registry.apply(counter('counter/2', 5));
assert.notEqual(fresh.mountKey, first.mountKey);
assert.throws(add, /remount/);
assert.equal(fresh.service.add(), 5);
const last = registry.inspect()[0];
assert.equal(last.application, options.application);
assert.equal(last.environment, options.environment);
assert.equal(last.descriptorId, 'src/counter.joinbud.ts#Counter');
assert.equal(last.generation, 3);
assert.equal(last.status, 'remount');
assert.match(last.reason, /changed/);
assert.equal(events.length, 3);
registry.dispose();

// Production and uninstrumented roots expose no diagnostic metadata.
const { inspectRuntime } = await import('@joinbud/devtools');
assert.equal(inspectRuntime(next), undefined);
