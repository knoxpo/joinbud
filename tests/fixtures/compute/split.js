// The same source for both builds: the server branch and the browser branch call different
// functions, and each build must carry only its own.
import { calculateAverage, calculateTotal } from 'virtual:joinbud/compute/accounting';

export const run = import.meta.env.SSR
  ? () => calculateAverage([1, 3])
  : () => calculateTotal({ quantity: 1, unitPriceMinor: 2n });
globalThis.joinbudSplit = run;
