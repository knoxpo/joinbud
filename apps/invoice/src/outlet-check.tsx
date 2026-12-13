import { createInjector } from '@joinbud/di';
import { RouterOutlet, RouterProvider } from '@joinbud/react/router';
import { createNavigation, createRouteMatcher, defineRoutes } from '@joinbud/router';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';

const routes = defineRoutes([{ id: 'invoice', path: '', component: () => <span>Invoice</span> }]);
const nav = createNavigation(createRouteMatcher(routes, { rootId: 'placement' }), {
  injector: createInjector(),
});
function Layout() {
  const [count, setCount] = useState(1);
  return (
    <RouterProvider navigation={nav}>
      <button type="button" onClick={() => setCount((count + 1) % 3)}>
        Change
      </button>
      {count >= 1 && <RouterOutlet />}
      {count >= 2 && <RouterOutlet />}
    </RouterProvider>
  );
}
void nav.navigate('/').then(() =>
  createRoot(document.body).render(
    <StrictMode>
      <Layout />
    </StrictMode>,
  ),
);
