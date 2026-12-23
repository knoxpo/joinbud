declare const __FEATURE__: { readonly app: { readonly [key: string]: unknown } };
export const read = (key: string) => __FEATURE__.app[key];
