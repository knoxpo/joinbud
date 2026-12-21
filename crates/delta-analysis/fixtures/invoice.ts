// Fixture for `joinbud delta explain`: one of everything the analyzer reports.
import { computed, signal } from '@joinbud/delta';
import { collection } from '@joinbud/delta/collections';

interface Line {
  id: string;
  quantity: number;
  unitPriceMinor: number;
}

const items = collection({ key: (line: Line) => line.id });
const discountMinor = signal(0);
const taxBasisPoints = signal(1800);
const wholesale = signal(false);

const subtotal = items.sum((line) => line.quantity * line.unitPriceMinor);
const base = computed(() => subtotal() - discountMinor());
const tax = computed(() => Math.round((base() * taxBasisPoints()) / 10_000));
const price = computed(() => (wholesale() ? base() : base() + tax()));

// The rate is read inside a selector, so the total never sees it change.
const scaled = items.sum((line) => line.quantity * taxBasisPoints());
// An operator created inside a computed throws at run time.
const active = computed(() => items.filter((line) => line.quantity > 0).size());

export { active, price, scaled };
