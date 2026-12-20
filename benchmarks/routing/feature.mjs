/** The eager and deferred variants import this identical route and component code. */
export function declarations(callbacks) {
  return [
    ...Array.from({ length: 32 }, (_, i) => ({ id: `archive-${i}`, path: `archive-${i}` })),
    {
      id: 'order',
      path: 'orders/:orderId',
      providers: [callbacks.draft],
      canActivate: [callbacks.enter],
      canDeactivate: [callbacks.leave],
      resolve: { label: callbacks.data },
      loadComponent: callbacks.view,
    },
  ];
}
