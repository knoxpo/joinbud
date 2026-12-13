type TargetPolicy = Pick<RouteDefinition, 'canActivate' | 'canActivateChild' | 'resolve'>;
function attachPolicies(tree: readonly RouteDefinition[], policies: Readonly<Record<string, TargetPolicy>>): readonly RouteDefinition[] {
  return tree.map(route => {
    const policy = Object.hasOwn(policies, route.id) ? policies[route.id] : {};
    if (!policy || Object.keys(policy).some(key => !['canActivate', 'canActivateChild', 'resolve'].includes(key)))
      throw Error('Unsupported target policy for ' + route.id);
    for (const key of Object.keys(policy.resolve ?? {}))
      if (Object.hasOwn(route.resolve ?? {}, key)) throw Error('Duplicate route resolver ' + key);
    const load = route.loadChildren;
    return {
      ...route,
      canActivate: [...(route.canActivate ?? []), ...(policy.canActivate ?? [])],
      canActivateChild: [...(route.canActivateChild ?? []), ...(policy.canActivateChild ?? [])],
      // Shared critical resolvers execute once on the authoritative server.
      ...(requiresRouteData ? {requiresRouteData: true} : {}),
      resolve: {...(!requiresRouteData && route.resolve), ...policy.resolve},
      ...(route.children && {children: attachPolicies(route.children, policies)}),
      ...(load && {loadChildren: async () => attachPolicies(await load(), policies)}),
    };
  });
}
