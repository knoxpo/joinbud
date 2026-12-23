export const start = () =>
  new Worker(new URL('./panel-worker.ts', import.meta.url), { type: 'module' });
