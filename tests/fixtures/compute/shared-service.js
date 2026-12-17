// A-31 across modules: a service exported for other modules to inject.

import { calculateAverage, calculateTotal } from 'virtual:joinbud/compute/accounting';
import { service } from '@joinbud/di';

export const Invoices = service(
  () => ({
    total: (quantity) => calculateTotal({ quantity, unitPriceMinor: 100n }),
    average: (values) => calculateAverage(values),
  }),
  { name: 'invoices', providedIn: 'root' },
);
