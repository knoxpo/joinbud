/** Router-disabled control: the same scope, guard, resolver and view work without matching,
 * navigation planning, history or snapshot publication. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createInjector, onDispose, service } from '../../packages/di/dist/index.js';

const now = Bun.nanoseconds;
let created = 0,
  disposed = 0;
const draft = service(
  () => {
    created++;
    onDispose(() => {
      disposed++;
    });
    return { note: '' };
  },
  { name: 'order draft', providedIn: null },
);
const enter = async () => {
  await Promise.resolve();
  return true;
};
const leave = async () => {
  await Promise.resolve();
  return true;
};
const data = async (injector, account, orderId) => {
  injector.get(draft);
  await Promise.resolve();
  return `${account}:${orderId}`;
};
const root = createInjector();
let view, current;
async function visit(id) {
  const start = now();
  if (current) assert(await leave());
  assert(await enter());
  const scope = root.createChild({ providers: [draft] });
  const label = await data(scope, 'a', String(id));
  current?.dispose();
  current = scope;
  const totalNs = now() - start;
  scope.get(draft).note = `draft-${id}`;
  view ??= (await import('./view.mjs')).default;
  assert.equal(view(label), `Order detail — a:${id}`);
  return { id, label, totalNs, withViewNs: now() - start };
}
const cold = await visit(1);
const warm = [];
for (let id = 2; id <= 21; id++) warm.push(await visit(id));
current.dispose();
root.dispose();
assert.equal(created, 21);
assert.equal(disposed, created);
const digest = createHash('sha256')
  .update(JSON.stringify([cold.label, warm.map((r) => r.label)]))
  .digest('hex');
console.log(JSON.stringify({ cold, warm, owners: { created, disposed }, digest }));
