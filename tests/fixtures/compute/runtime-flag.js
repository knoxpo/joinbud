// A runtime decision is not proof: both branches stay.
import { calculateAverage, calculateTotal } from 'virtual:joinbud/compute/accounting';

if (globalThis.useTotals) calculateTotal({ quantity: 1, unitPriceMinor: 1n });
else calculateAverage([1, 2]);
