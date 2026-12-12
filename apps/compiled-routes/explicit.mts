import { defineRoutes } from '@joinbud/router';
export const routes = defineRoutes([
  {
    id: 'billing',
    path: 'billing',
    loadChildren: () => import('./lazy.mts').then((m) => m.routes),
  },
]);
