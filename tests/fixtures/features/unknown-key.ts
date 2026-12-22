declare const __FEATURE__: { readonly app: { readonly typo: boolean } };
export const panel = __FEATURE__.app.typo ? () => import('./panel') : undefined;
