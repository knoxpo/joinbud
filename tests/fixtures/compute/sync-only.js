// Only the synchronous form of one binding is used.

import { calculateTotalSync, ready } from 'virtual:joinbud/compute/accounting';

globalThis.addEventListener('click', async () => {
  await ready();
  calculateTotalSync({ quantity: 2, unitPriceMinor: 100n });
});
