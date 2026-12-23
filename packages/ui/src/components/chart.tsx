// Small charts in one ink. Every value can be read without a pointer.
import { type ReactNode, useId, useState } from 'react';
import { cn } from '../lib/utils.ts';

const full = new Intl.NumberFormat('en');
const short = new Intl.NumberFormat('en', { notation: 'compact' });

/** One number with its name. */
export const Figure = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex min-w-0 flex-col gap-1">
    <p className="text-sm text-muted-foreground">{label}</p>
    <p className="text-2xl font-semibold tracking-tight">{children}</p>
  </div>
);

/** The next round number of which the half is round, too. */
function ceiling(max: number) {
  const power = 10 ** Math.floor(Math.log10(Math.max(max, 1)));
  return [2, 4, 6, 8, 10].map((step) => step * power).find((top) => top >= max) ?? max;
}

/** One column for each step of time. The pointer or the arrow keys choose one to read. */
export function Columns({
  label,
  unit,
  points,
}: {
  label: string;
  /** What is counted, such as `uses`. */
  unit: string;
  points: readonly (readonly [name: string, value: number])[];
}) {
  const [at, setAt] = useState<number>();
  const id = useId();
  const top = ceiling(Math.max(...points.map(([, value]) => value)));
  const say = (i: number) => `${points[i]?.[0]}: ${full.format(points[i]?.[1] ?? 0)} ${unit}`;
  const last = points.length - 1;
  const read = Math.min(at ?? last, last);
  return (
    <figure className="flex flex-col gap-2">
      <div className="grid grid-cols-[1fr_auto] gap-x-3">
        <div
          className="relative h-40"
          onPointerMove={({ currentTarget, clientX }) => {
            const { left, width } = currentTarget.getBoundingClientRect();
            const i = Math.floor(((clientX - left) / width) * points.length);
            setAt(Math.min(Math.max(i, 0), last));
          }}
          onPointerLeave={() => setAt(undefined)}
        >
          {[0, 50, 100].map((height) => (
            <span
              key={height}
              className="absolute inset-x-0 border-t"
              style={{ bottom: `${height}%` }}
            />
          ))}
          <div className="absolute inset-0 flex items-end">
            {points.map(([name, value], i) => (
              <span key={name} className="flex h-full flex-1 items-end justify-center px-px">
                <span
                  className={cn(
                    'w-full max-w-6 rounded-t-sm bg-primary',
                    at !== undefined && at !== i && 'opacity-40',
                  )}
                  // A use must not disappear next to a day with thousands.
                  style={{ height: value ? `max(${(100 * value) / top}%, 2px)` : 0 }}
                />
              </span>
            ))}
          </div>
          <label htmlFor={id} className="sr-only">
            {label}
          </label>
          <input
            id={id}
            type="range"
            className="peer absolute inset-0 size-full cursor-default opacity-0"
            aria-valuetext={say(read)}
            min={0}
            max={last}
            value={read}
            onFocus={() => setAt(read)}
            onBlur={() => setAt(undefined)}
            onChange={(event) => setAt(event.currentTarget.valueAsNumber)}
          />
          <span className="pointer-events-none absolute -inset-1 rounded-md ring-ring peer-focus-visible:ring-2" />
          {at !== undefined && (
            <span
              className="pointer-events-none absolute top-0 z-10 rounded-md border bg-popover px-2 py-1 text-xs whitespace-nowrap shadow-md"
              style={
                at * 2 < last
                  ? { left: `${(100 * (at + 1)) / points.length}%` }
                  : { right: `${100 - (100 * at) / points.length}%` }
              }
            >
              <strong className="font-semibold">{full.format(points[at]?.[1] ?? 0)}</strong>{' '}
              <span className="text-muted-foreground">
                {unit}, {points[at]?.[0]}
              </span>
            </span>
          )}
        </div>
        <div
          aria-hidden
          className="flex h-40 flex-col justify-between text-right text-xs leading-0 text-muted-foreground tabular-nums"
        >
          <span>{short.format(top)}</span>
          <span>{short.format(top / 2)}</span>
          <span>0</span>
        </div>
        <div aria-hidden className="flex justify-between pt-2 text-xs text-muted-foreground">
          <span>{points[0]?.[0]}</span>
          <span>{points[last]?.[0]}</span>
        </div>
      </div>
      <table className="sr-only">
        <caption>{label}</caption>
        <tbody>
          {points.map(([name, value]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/** Names with a bar and its value, in the order they are given. */
export function Bars({
  label,
  bars,
}: {
  label: string;
  bars: readonly { readonly key: string; readonly name: ReactNode; readonly value: number }[];
}) {
  const max = Math.max(1, ...bars.map(({ value }) => value));
  return (
    <ol className="flex flex-col gap-3 text-sm" aria-label={label}>
      {bars.map(({ key, name, value }) => (
        <li key={key} className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1">
          <span className="min-w-0 truncate">{name}</span>
          <span className="tabular-nums">{full.format(value)}</span>
          <span className="col-span-2 h-2 rounded-r-full bg-muted">
            <span
              className="block h-full rounded-r-full bg-primary"
              style={{ width: `${(100 * value) / max}%` }}
            />
          </span>
        </li>
      ))}
    </ol>
  );
}

/** A value on each line, and how much it differs, with an interval around the difference. The
 * interval is dark when it does not include zero. */
export function Intervals({
  label,
  rows,
  format,
}: {
  label: string;
  rows: readonly {
    readonly key: string;
    readonly name: string;
    /** The value itself. */
    readonly value: string;
    /** The difference, its lowest and its highest. */
    readonly interval?: readonly [value: number, low: number, high: number];
    readonly note?: string;
  }[];
  format: (difference: number) => string;
}) {
  const ends = rows.flatMap(({ interval }) => interval?.map(Math.abs) ?? []);
  const reach = 1.1 * Math.max(0.01, ...ends);
  const at = (value: number) => `${50 + (50 * value) / reach}%`;
  return (
    <figure className="flex flex-col gap-2 text-sm">
      <ul aria-label={label} className="flex flex-col divide-y">
        {rows.map(({ key, name, value, interval, note }) => (
          <li key={key} className="grid gap-x-6 gap-y-1 py-3 first:pt-0 sm:grid-cols-2">
            <div className="flex min-w-0 flex-wrap justify-between gap-x-4">
              <span className="font-medium">{name}</span>
              <span className="tabular-nums">{value}</span>
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              {interval && (
                <>
                  <div aria-hidden className="relative h-5">
                    <span className="absolute inset-y-0 left-1/2 border-l border-muted-foreground/60" />
                    <span
                      className={cn(
                        'absolute inset-y-0 my-auto h-0.5',
                        interval[1] > 0 || interval[2] < 0 ? 'bg-primary' : 'bg-muted-foreground',
                      )}
                      style={{ left: at(interval[1]), right: `calc(100% - ${at(interval[2])})` }}
                    />
                    <span
                      className={cn(
                        'absolute inset-y-0 my-auto size-2.5 -translate-x-1/2 rounded-full ring-2 ring-card',
                        interval[1] > 0 || interval[2] < 0 ? 'bg-primary' : 'bg-muted-foreground',
                      )}
                      style={{ left: at(interval[0]) }}
                    />
                  </div>
                  <span className="tabular-nums">
                    {format(interval[0])}{' '}
                    <span className="text-muted-foreground">
                      ({format(interval[1])} to {format(interval[2])})
                    </span>
                  </span>
                </>
              )}
              {note && <span className="text-muted-foreground">{note}</span>}
            </div>
          </li>
        ))}
      </ul>
      {ends.length > 0 && (
        <div className="grid gap-x-6 text-xs text-muted-foreground sm:grid-cols-2">
          <div aria-hidden className="flex justify-between sm:col-start-2">
            <span>{format(-reach)}</span>
            <span>Same as control</span>
            <span>{format(reach)}</span>
          </div>
          <figcaption className="pt-2 sm:col-start-2">
            The line is the 95% interval of the difference.
          </figcaption>
        </div>
      )}
    </figure>
  );
}

const tones = {
  strong: 'bg-primary',
  medium: 'bg-muted-foreground',
  weak: 'bg-foreground/20',
  danger: 'bg-destructive',
} as const;

/** One whole in parts. The parts are named with their numbers below. */
export function Parts({
  parts,
}: {
  parts: readonly {
    readonly name: string;
    readonly value: number;
    readonly tone: keyof typeof tones;
  }[];
}) {
  const shown = parts.filter(({ value }) => value > 0);
  return (
    <div className="flex flex-col gap-2 text-sm">
      <div aria-hidden className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-card">
        {shown.map(({ name, value, tone }) => (
          <span
            key={name}
            title={`${name}: ${value}`}
            className={tones[tone]}
            style={{ flexGrow: value }}
          />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {shown.map(({ name, value, tone }) => (
          <li key={name} className="flex items-center gap-2 text-muted-foreground">
            <span aria-hidden className={cn('size-2 rounded-full', tones[tone])} />
            {name} <span className="text-foreground tabular-nums">{value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
