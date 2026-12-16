// A-31: a live service of which only one member is ever asked for.

import { calculateAverage, calculateTotal } from 'virtual:joinbud/compute/accounting';
import { inject, service } from '@joinbud/di';

const Invoices = service(
  () => ({
    total: (quantity: number) => calculateTotal({ quantity, unitPriceMinor: 100n }),
    average: (values: number[]) => calculateAverage(values),
  }),
  { name: 'invoices', providedIn: 'root' },
);

globalThis.addEventListener('click', () => inject(Invoices).total(2));
