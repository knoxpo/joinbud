// Typechecked against the generated declarations; never run.
import { calculateTotal, echo, type Sample, scale } from 'virtual:joinbud/compute/accounting';

export async function typed(sample: Sample, signal: AbortSignal) {
  const total: bigint = (await calculateTotal({ quantity: 1, unitPriceMinor: 1n })).totalMinor;
  const scaled: bigint = await scale(total, 2, { signal });
  const back: (string | null)[] = (await echo(sample)).list;
  // @ts-expect-error a 64-bit field takes a bigint, not a number.
  await calculateTotal({ quantity: 1, unitPriceMinor: 1 });
  // @ts-expect-error unknown fields are rejected.
  await calculateTotal({ quantity: 1, unitPriceMinor: 1n, extra: true });
  return [scaled, back] as const;
}
