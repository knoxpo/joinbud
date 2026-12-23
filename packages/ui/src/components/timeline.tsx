// What happened or will happen, along a line, with a heading for each day.
import type { ReactNode } from 'react';
import { cn } from '../lib/utils.ts';

export interface TimelineEntry {
  readonly key: string | number;
  readonly atMs: number;
  readonly icon: ReactNode;
  /** `danger` for what failed or was stopped, `strong` for what changed something for people. */
  readonly tone?: 'danger' | 'strong' | undefined;
  /** Instead of the time of day. */
  readonly time?: ReactNode;
  readonly children: ReactNode;
}

const startOf = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
const near = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

/** The day in words, such as Today or Wednesday, 23 December 2026. */
export function sayDay(atMs: number, now: number): string {
  // Days with a change of the clocks are not 24 hours long.
  const days = Math.round((startOf(atMs) - startOf(now)) / 86_400_000);
  if (Math.abs(days) <= 1) {
    const text = near.format(days, 'day');
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  return new Date(atMs).toLocaleDateString(undefined, { dateStyle: 'full' });
}

const tones = {
  danger: 'border-destructive/40 bg-destructive/10 text-destructive',
  strong: 'border-foreground bg-foreground text-background',
};

export function Timeline({ label, entries }: { label: string; entries: readonly TimelineEntry[] }) {
  const now = Date.now();
  return (
    <ol aria-label={label} className="flex flex-col text-sm">
      {entries.map(({ key, atMs, icon, tone, time, children }, i) => {
        const day = startOf(atMs);
        const before = entries[i - 1];
        const after = entries[i + 1];
        return (
          <li key={key}>
            {(!before || startOf(before.atMs) !== day) && (
              <h3 className={cn('pb-3 text-xs font-medium text-muted-foreground', i > 0 && 'pt-3')}>
                {sayDay(atMs, now)}
              </h3>
            )}
            <div className="relative flex gap-3 pb-6">
              {after && startOf(after.atMs) === day && (
                <span aria-hidden className="absolute top-8 bottom-0 left-4 w-px bg-border" />
              )}
              <span
                aria-hidden
                className={cn(
                  'flex size-8 shrink-0 items-center justify-center rounded-full border bg-card text-muted-foreground [&>svg]:size-4',
                  tone && tones[tone],
                )}
              >
                {icon}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-1 pt-1.5 [overflow-wrap:anywhere]">
                {children}
              </div>
              <span className="shrink-0 pt-1.5 text-xs text-muted-foreground tabular-nums">
                {time ?? (
                  <time dateTime={new Date(atMs).toISOString()}>
                    {new Date(atMs).toLocaleTimeString(undefined, { timeStyle: 'short' })}
                  </time>
                )}
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
