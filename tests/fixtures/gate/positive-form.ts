declare const __FEATURE__: { readonly app: { readonly home: 'classic' | 'modern' } };
export const modern = __FEATURE__.app.home === 'modern' ? () => import('./modern') : undefined;
