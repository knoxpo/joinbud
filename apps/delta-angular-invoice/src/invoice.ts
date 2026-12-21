// The invoice model: plain Delta state, independent of any framework.
import { computed, signal } from '@joinbud/delta';
import { collection } from '@joinbud/delta/collections';
import { store } from '@joinbud/delta/store';

export interface Line {
  id: string;
  description: string;
  quantity: number;
  /** Integer minor units (paise, cents). */
  unitPriceMinor: number;
}

export function createInvoice() {
  const lines = collection({
    key: (line: Line) => line.id,
    initial: [
      { id: 'L1', description: 'Cotton fabric (m)', quantity: 12, unitPriceMinor: 45_000 },
      { id: 'L2', description: 'Thread spool', quantity: 30, unitPriceMinor: 2_500 },
      { id: 'L3', description: 'Buttons (pack)', quantity: 8, unitPriceMinor: 12_000 },
    ],
  });
  const details = store({ customer: 'Acme Textiles', taxBasisPoints: 1800 });
  const discountMinor = signal(0);
  const amount = (line: Line) => line.quantity * line.unitPriceMinor;
  // Maintained per changed line: editing one quantity does not re-add every line.
  const subtotal = lines.sum(amount);
  const base = computed(() => subtotal() - discountMinor());
  const tax = computed(() => Math.round((base() * details.field('taxBasisPoints')()) / 10_000));
  const total = computed(() => base() + tax());
  const largest = lines.sortBy((a, b) => amount(b) - amount(a)).limit(3);
  let next = 4;
  return {
    lines,
    details,
    discountMinor,
    subtotal,
    tax,
    total,
    largest,
    amount,
    add() {
      lines.insert({
        id: `L${next}`,
        description: `Item ${next}`,
        quantity: 1,
        unitPriceMinor: 10_000,
      });
      next++;
    },
    remove: (id: string) => lines.remove(id),
    setQuantity: (id: string, quantity: number) =>
      lines.patch(id, { quantity: Number.isSafeInteger(quantity) && quantity >= 0 ? quantity : 0 }),
  };
}
export type Invoice = ReturnType<typeof createInvoice>;

export const money = (minor: number) =>
  (minor / 100).toLocaleString('en-IN', { style: 'currency', currency: 'INR' });
