import { defineRoutes } from '@joinbud/router';
export const routes = defineRoutes([
  {
    id: 'search',
    path: 'search',
    query: {
      term: {
        required: true,
        parse(values: readonly string[]) {
          if (values.length !== 1 || !values[0]) throw Error('Expected a single search term');
          return values[0];
        },
        serialize(term: string) {
          return [term];
        },
      },
    },
  },
  {
    id: 'billing',
    path: 'billing',
    loadChildren: () => import('./lazy.mts').then((m) => m.routes),
  },
]);
