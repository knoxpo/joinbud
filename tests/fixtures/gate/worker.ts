declare const __FEATURE__: { readonly app: { readonly typo: boolean } };
postMessage(__FEATURE__.app.typo);
