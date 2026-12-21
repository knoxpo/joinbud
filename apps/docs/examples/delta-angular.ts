/** Bridge JoinBud Delta and Angular signals in both directions, one way each. */
import assert from 'node:assert/strict';
import { Injector, computed as ngComputed, runInInjectionContext, signal } from '@angular/core';
import { computed } from '@joinbud/delta';
import { collection } from '@joinbud/delta/collections';
import { fromAngularSignal, toAngularSignal } from '@joinbud/delta-angular';

// #region to-angular
const lines = collection({
  key: (line: { id: string; quantity: number }) => line.id,
  initial: [{ id: 'A', quantity: 2 }],
});
const units = lines.sum((line) => line.quantity);

// In a component or service, or with `{ injector }`: ends when that injector is destroyed.
const injector = Injector.create({ providers: [] });
const ngUnits = runInInjectionContext(injector, () => toAngularSignal(units));
const label = ngComputed(() => `${ngUnits()} units`); // a native Angular signal
lines.insert({ id: 'B', quantity: 3 });
// #endregion

// #region from-angular
// Angular state feeding Delta. Updates arrive when Angular runs its effects, so this needs a
// running application (exercised by the delta-angular browser fixture).
export class DiscountPanel {
  readonly percent = signal(10);
  private readonly deltaPercent = fromAngularSignal(this.percent);
  readonly discounted = toAngularSignal(computed(() => units() * (1 - this.deltaPercent() / 100)));
}
// #endregion

assert.equal(label(), '5 units');
