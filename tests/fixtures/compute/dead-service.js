// A-30: a service and a lazy computed that no retained code reaches.

import { calculateAverage, calculateTotal } from 'virtual:joinbud/compute/accounting';
import { computed } from '@joinbud/delta';
import { inject, service } from '@joinbud/di';

const Reports = service(() => ({ average: (values) => calculateAverage(values) }), {
  name: 'reports',
  providedIn: 'root',
});

// biome-ignore lint/correctness/noUnusedVariables: the fixture is the uncalled function.
function neverCalled() {
  return inject(Reports).average([1]);
}

// biome-ignore lint/correctness/noUnusedVariables: the fixture is the unread computed.
const lazy = computed(() => calculateTotal({ quantity: 1, unitPriceMinor: 1n }));

console.log('application');
