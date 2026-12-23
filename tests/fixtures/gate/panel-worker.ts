declare const __FEATURE__: { readonly app: { readonly home: 'classic' | 'modern' } };
const modern = __FEATURE__.app.home === 'classic' ? undefined : () => import('./modern');
modern?.().then((loaded) => postMessage(loaded.default));

export {};
