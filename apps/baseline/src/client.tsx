import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { Baseline } from './Counter';

const root = document.querySelector<HTMLElement>('#root');
if (!root) throw new Error('Missing baseline root');
const app = (
  <StrictMode>
    <Baseline initial={Number(root.dataset.initial ?? 0)} />
  </StrictMode>
);
if (root.hasChildNodes()) hydrateRoot(root, app);
else createRoot(root).render(app);
