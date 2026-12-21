# @joinbud/decorators

Decorators on plain functions, for any TypeScript project.

```ts
import { defineDecorator } from '@joinbud/decorators';

export const logged = defineDecorator('logged', (fn, ctx) => (...args) => {
  console.log(ctx.name, args);
  return fn(...args);
});
```

`@logged export function add(a: number, b: number) {}` needs the build plugin, which lowers it to
`__jbDecorate(function add() {}, [logged], meta)`. The Vite and Bun plugins are in progress.
Until they ship, call `__jbDecorate` by hand. Read a function's decorators and metadata with
`decoratorsOf(fn)`.
