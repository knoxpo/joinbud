// Times when a feature is there again and again, such as every Friday evening.
import { own } from './policy.ts';
import type { Published } from './scope.tsx';

export interface Time {
  /** Monday is 1, and Sunday is 7. */
  readonly days: readonly number[];
  readonly from: string;
  /** The end of the day before when it is not after `from`, so `00:00` is midnight. */
  readonly to: string;
}
export interface Repeat {
  /** Name of a time zone, such as Europe/Berlin. */
  readonly zone: string;
  readonly times: readonly Time[];
}
export type Repeats = Readonly<Record<string, Repeat>>;

const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const shortDays = days.map((day, i) => [String(i + 1), day.slice(0, 3)] as const);

function sayDays(chosen: readonly number[]): string {
  const all = [...new Set(chosen)].sort((a, b) => a - b);
  if (all.length === 7) return 'Every day';
  const names = all.map((day) => days[day - 1] ?? '');
  const [first, last] = [all[0] ?? 0, all.at(-1) ?? 0];
  if (all.length > 2 && last - first === all.length - 1)
    return `Every ${names[0]} to ${names.at(-1)}`;
  return `Every ${names.join(', ').replace(/, ([^,]*)$/, ' and $1')}`;
}

function sayTime({ days, from, to }: Time): string {
  const when = sayDays(days);
  if (from === to) return from === '00:00' ? `${when}, all day` : `${when}, 24 hours from ${from}`;
  // Midnight ends the day, and any other earlier time is on the next one.
  const next = to < from && to !== '00:00' ? ' on the next day' : '';
  return `${when}, ${from} to ${to}${next}`;
}

export const sayRepeat = ({ zone, times }: Repeat): string[] =>
  times.map((time) => `${sayTime(time)} (${zone})`);

/** Features whose repeating times are not the same in both. */
export function changedRepeats(before: Repeats = {}, after: Repeats = {}): string[] {
  const text = (all: Repeats, name: string) => sayRepeat(own(all, name) ?? noTimes).join('\n');
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (name) => text(before, name) !== text(after, name),
  );
}
const noTimes: Repeat = { zone: '', times: [] };

/**
 * What is published for each feature, with the window that the server chose for repeating times.
 * Use it to say what is on now, and `content` for what somebody edits.
 */
export function inEffect(published: Published | undefined): Published['content'] {
  const { content = {}, repeats = {}, config } = published ?? {};
  const all: Record<string, Published['content'][string]> = { ...content };
  for (const name of Object.keys(repeats)) {
    const window = (own<object>(config?.features ?? {}, name) as { window?: object } | undefined)
      ?.window;
    if (window) all[name] = { ...own(content, name), window } as Published['content'][string];
  }
  return all;
}
