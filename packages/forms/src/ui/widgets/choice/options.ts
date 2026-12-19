import { useEffect, useMemo, useState } from 'react';
import type { ChoiceEntry, ChoiceOption, ChoiceSource } from '../../types.js';
import { useWidgetRequest } from './request.js';

const empty: readonly never[] = [];

export function indexChoices<TData>(entries: readonly ChoiceEntry<TData>[]) {
  const choices = new Map<string, ChoiceOption<TData>>();
  function visit(entries: readonly ChoiceEntry<TData>[]) {
    for (const entry of entries) {
      if (entry.value !== undefined) choices.set(entry.value, entry);
      if (entry.children) visit(entry.children);
    }
  }
  visit(entries);
  return choices;
}

/** Supplies the same current choices and selected labels to built-in widgets and app overrides. */
export function useChoiceOptions<TData>(
  source: ChoiceSource<TData> | undefined,
  selectedIds: readonly string[],
  { lookup, active }: { lookup: boolean; active: boolean },
) {
  const [query, setQuery] = useState('');
  const provider = source && typeof source !== 'function' && 'load' in source ? source : undefined;
  const remote = typeof source === 'function' || provider !== undefined;
  const [cache, setCache] = useState<{
    source: typeof source;
    known: ReadonlyMap<string, ChoiceOption<TData>>;
    absent: ReadonlySet<string>;
  }>();
  const browse = useMemo(() => {
    if (!active) return undefined;
    const text = lookup ? query : '';
    if (typeof source === 'function')
      return (signal: AbortSignal) => source({ query: text, signal });
    if (provider) return (signal: AbortSignal) => provider.load({ query: text, signal });
    return undefined;
  }, [source, provider, lookup, query, active]);
  const results = useWidgetRequest(browse);
  const options: readonly ChoiceEntry<TData>[] =
    results.status === 'ready'
      ? results.data
      : source && typeof source !== 'function' && !('load' in source)
        ? source
        : empty;
  const listed = useMemo(() => indexChoices(options), [options]);
  const cached = cache?.source === source ? cache : undefined;
  const missingKey = JSON.stringify(
    [...new Set(selectedIds)].filter(
      (id) => !listed.has(id) && !cached?.known.has(id) && !cached?.absent.has(id),
    ),
  );
  const missing = useMemo(() => JSON.parse(missingKey) as string[], [missingKey]);
  const resolve = useMemo(() => {
    if (!active || !lookup || !provider?.resolveSelected || missing.length === 0) return undefined;
    const lookupSelected = provider.resolveSelected.bind(provider);
    return (signal: AbortSignal) => lookupSelected(missing, { signal });
  }, [provider, missing, lookup, active]);
  const selected = useWidgetRequest(resolve);
  const resolved = selected.status === 'ready' ? selected.data : undefined;
  const selectedKey = JSON.stringify(selectedIds);
  const ids = useMemo(() => JSON.parse(selectedKey) as string[], [selectedKey]);

  useEffect(() => {
    if (!remote) return;
    setCache((current) => {
      const previous = current?.source === source ? current : undefined;
      const matches = resolved ? indexChoices(resolved) : undefined;
      const known = new Map<string, ChoiceOption<TData>>();
      const absent = new Set<string>();
      for (const id of ids) {
        const match = listed.get(id) ?? matches?.get(id) ?? previous?.known.get(id);
        if (match) known.set(id, match);
        else if (previous?.absent.has(id) || (resolved && missing.includes(id))) absent.add(id);
      }
      if (
        previous &&
        known.size === previous.known.size &&
        absent.size === previous.absent.size &&
        [...known].every(([id, value]) => previous.known.get(id) === value) &&
        [...absent].every((id) => previous.absent.has(id))
      ) {
        return current;
      }
      return { source, known, absent };
    });
  }, [source, remote, ids, listed, resolved, missing]);

  const resolvedById = resolved && indexChoices(resolved);
  const selectedOptions = selectedIds.map(
    (id) =>
      listed.get(id) ?? resolvedById?.get(id) ?? cached?.known.get(id) ?? { value: id, label: id },
  );

  return {
    options,
    selectedOptions,
    search: lookup && remote ? { query, setQuery } : undefined,
    resultsRequest: {
      status: remote ? results.status : ('ready' as const),
      message: results.status === 'error' ? 'Could not load choices.' : undefined,
      retry: results.status === 'error' ? results.retry : undefined,
    },
    selectedRequest: {
      status:
        lookup &&
        active &&
        provider?.resolveSelected &&
        selectedIds.length > 0 &&
        missing.length === 0
          ? ('ready' as const)
          : selected.status,
      message: selected.status === 'error' ? 'Could not look up the saved selection.' : undefined,
      retry: selected.status === 'error' ? selected.retry : undefined,
    },
  };
}
