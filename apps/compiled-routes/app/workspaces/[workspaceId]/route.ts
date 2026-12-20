export const route = {
  id: 'workspace',
  query: {
    view: {
      parse: (values: readonly string[]) => ({ compact: values[0] === 'compact' }),
      serialize: (mode: 'compact' | 'expanded') => (mode === 'compact' ? ['compact'] : []),
    },
    page: {
      parse: (values: readonly string[]) => Number(values[0] ?? 1),
      serialize: (value: number) => [String(value)],
    },
  },
} as const;
