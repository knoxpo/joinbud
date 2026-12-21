/** Read JoinBud Delta signals and rows in Vue as read-only refs, rendered here on the server. */
import assert from 'node:assert/strict';
import { collection } from '@joinbud/delta/collections';
import { toVueRef, toVueRow } from '@joinbud/delta-vue';
import { createSSRApp, defineComponent, h } from 'vue';
import { renderToString } from 'vue/server-renderer';

// #region vue
const lines = collection({
  key: (line: { id: string; quantity: number }) => line.id,
  initial: [
    { id: 'A', quantity: 2 },
    { id: 'B', quantity: 5 },
  ],
});
const units = lines.sum((line) => line.quantity);

const Invoice = defineComponent(() => {
  // Ended with the component's scope; on the server nothing is subscribed.
  const total = toVueRef(units);
  const first = toVueRow(lines, 'A');
  return () => h('p', null, `${total.value} units, line A: ${first.value?.quantity}`);
});
// #endregion

assert.equal(await renderToString(createSSRApp(Invoice)), '<p>7 units, line A: 2</p>');
