// Which entries of a list somebody wants to see. The address has it, so that a link shows the same.
import { useRoute } from '@joinbud/react/router';
import type { FilterValues } from '@joinbud/ui/filters';
import { useState } from 'react';
import { readTime } from './policy.ts';

/** The filters of a page, by the keys of its fields. */
export function useFilters(keys: readonly string[]) {
  const { queryParamMap: query } = useRoute().match;
  const [values, setValues] = useState<FilterValues>(() =>
    Object.fromEntries(
      keys.flatMap((key) => {
        const all = [...query.getAll(key)];
        return all.length ? [[key, all]] : [];
      }),
    ),
  );
  const change = (next: FilterValues) => {
    setValues(next);
    const address = new URL(location.href);
    for (const key of keys) {
      address.searchParams.delete(key);
      for (const value of next[key] ?? []) address.searchParams.append(key, value);
    }
    // Not a navigation: the page stays, and the focus with it.
    history.replaceState(history.state, '', address);
  };
  return [values, change] as const;
}

/** Whether one of its values was chosen, or nothing. */
export const fits = (chosen: readonly string[] | undefined, ...own: (string | undefined)[]) =>
  !chosen?.length || own.some((value) => value !== undefined && chosen.includes(value));

/** Filters for the server, with the time as it wants it. */
export function filterQuery({ time = [], ...rest }: FilterValues): [string, string][] {
  const [from = '', until = ''] = time;
  return [
    ...Object.entries(rest).flatMap(([key, values]) =>
      values.map((value): [string, string] => [key, value]),
    ),
    ...(
      [
        ['since', readTime(from, [])],
        ['until', readTime(until, [])],
      ] as const
    ).flatMap(([key, ms]): [string, string][] => (ms === undefined ? [] : [[key, String(ms)]])),
  ];
}

/** Each value that somebody can choose, once and in order. */
export const choices = (values: Iterable<string | undefined>) =>
  [...new Set(values)].filter((value): value is string => Boolean(value)).sort();
