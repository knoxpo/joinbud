// A-31 counterexample: the instance leaves as a whole, so any member may be called.

import { calculateAverage, calculateTotal } from 'virtual:joinbud/compute/accounting';
import { inject, service } from '@joinbud/di';

const Invoices = service(
  () => ({
    total: (quantity) => calculateTotal({ quantity, unitPriceMinor: 100n }),
    average: (values) => calculateAverage(values),
  }),
  { name: 'invoices', providedIn: 'root' },
);

globalThis.addEventListener('click', () => {
  globalThis.joinbudInvoices = inject(Invoices);
});
