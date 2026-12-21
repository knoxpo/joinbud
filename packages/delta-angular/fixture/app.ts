// The fixture's component and state, shared by the server render (run.ts, in Bun) and the
// browser (main.ts). Compiled just in time, so neither needs an Angular build step.
import '@angular/compiler';
import { Component, signal } from '@angular/core';
import { batch, computed, signal as deltaSignal } from '@joinbud/delta';
import { collection } from '@joinbud/delta/collections';
import { fromAngularSignal, toAngularSignal } from '../src/index.ts';

interface Line {
  id: number;
  quantity: number;
}
export const items = collection({
  key: (row: Line) => row.id,
  initial: Array.from({ length: 20 }, (_, id) => ({ id, quantity: id })),
});
export const total = items.sum((row) => row.quantity);
export const calls = { predicate: 0 };
export const fail = deltaSignal(false);
const risky = computed(() => {
  if (fail()) throw new Error('derived failure');
  return 'fine';
});

export { batch };

export const App = Component({
  selector: 'app-root',
  template: `
    <output id="total">{{ total() }}</output>
    <output id="big">{{ big() }}</output>
    <output id="row">{{ row()?.quantity }}</output>
    <output id="risky">{{ risky() }}</output>
    <button id="discount" type="button" (click)="discount.set(discount() + 10)">{{ discount() }}</button>
    <output id="net">{{ net() }}</output>
  `,
})(
  class {
    // A view owned by this component instance: nothing else keeps it observed.
    readonly view = items.filter((row) => {
      calls.predicate++;
      return row.quantity >= 10;
    });
    readonly total = toAngularSignal(total);
    readonly big = toAngularSignal(this.view.size);
    readonly row = toAngularSignal(items.row(3));
    readonly risky = toAngularSignal(risky);
    // Angular -> Delta -> Angular: an Angular signal feeds a Delta computed.
    readonly discount = signal(0);
    private readonly deltaDiscount = fromAngularSignal(this.discount);
    readonly net = toAngularSignal(computed(() => total() - this.deltaDiscount()));
  },
);
