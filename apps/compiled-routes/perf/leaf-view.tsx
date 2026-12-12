export interface Counters {
  layers: number;
  leaves: number;
}
export function Button({
  counts,
  value,
  inc,
}: {
  counts: Counters;
  value: number;
  inc: () => void;
}) {
  counts.leaves++;
  return (
    <button type="button" data-leaf="" onClick={inc}>
      {value}
    </button>
  );
}
