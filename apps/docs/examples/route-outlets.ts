/** Render a route-owned outlet and native anchor from a committed request snapshot. */
import assert from 'node:assert/strict';
import { createInjector } from '@joinbud/di';
import { createNavigation, createRouteMatcher, defineRoutes } from '@joinbud/router';
import { RouterLink, RouterOutlet, RouterProvider, useRoute } from '@joinbud/router/react';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';

function Profile() {
  return createElement('h1', null, 'Profile ', useRoute().match.params.person);
}
function Layout() {
  return createElement(
    'section',
    null,
    createElement(RouterOutlet, {}),
    createElement(RouterLink, { href: '/people/7' }, 'Permalink'),
  );
}
const routes = defineRoutes([
  {
    id: 'layout',
    path: '',
    component: Layout,
    children: [{ id: 'person', path: 'people/:person', component: Profile }],
  },
]);
const root = createInjector();
const nav = createNavigation(createRouteMatcher(routes, { rootId: 'people' }), { injector: root });
try {
  await nav.navigate({ routeId: 'person', params: { person: '7' } });
  const html = renderToString(createElement(RouterProvider<typeof routes>, { navigation: nav }));
  assert.ok(html.includes('<h1>Profile <!-- -->7</h1>'));
  assert.ok(html.includes('href="/people/7"'));
} finally {
  nav.dispose();
  root.dispose();
}
