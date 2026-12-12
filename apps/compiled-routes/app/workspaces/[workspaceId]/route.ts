export const route = {
  id: 'workspace',
  query: {
    page: {
      parse: (values: readonly string[]) => Number(values[0] ?? 1),
      serialize: (value: number) => [String(value)],
    },
  },
} as const;
