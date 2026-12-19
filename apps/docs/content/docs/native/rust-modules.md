# Rust modules

`--native` compiles one TypeScript function to Rust. The function is built into a small executable, and the app calls it in place of the TypeScript version. This is the `hybrid` build profile.

The accepted subset is deliberately narrow. It exists to prove the path from TypeScript source to compiled Rust inside a native app, not to speed up general code.

## Select a module

```ts
// src/subtotal.ts
export function subtotal(quantity: number, unitPriceCents: number): number {
  return quantity * unitPriceCents;
}
```

```sh
joinbud-native build src/App.tsx --native src/subtotal.ts
```

The app imports and calls `subtotal` as usual. The build replaces that import with a call into the compiled function.

## What the module may contain

- exactly one statement: an exported, named function;
- parameters that are required, uniquely named and typed `number`;
- a `number` return type;
- a body that is a single `return` of an expression made from the parameters, non-negative whole-number literals, parentheses, `+` and `*`.

No imports, no other exports, no local variables, no subtraction or division. Anything else is a `NATIVE_RUST` diagnostic at the offending position. A module that is selected but not imported by the app is `NATIVE_UNUSED_MODULE`.

## Numbers are whole and bounded

Rust evaluates the function with integers. Each argument must be a whole number from 0 to 1,000,000. The compiler also checks that the largest possible result fits in a JavaScript safe integer and rejects the function if it might not.

At run time, an argument that is fractional, negative or above the limit throws a `RangeError`. This differs from the TypeScript function, which would accept any `number`. Only select functions whose inputs you know are whole and in range, such as quantities and amounts in cents.

## What the build adds

A hybrid build's generation folder also contains `generated.rs` and the compiled `joinbud-calculation` executable, and its manifest records the exported name, the source file and the source span the Rust was generated from.

## When to leave it out

Without `--native`, all of your code runs in Node.js, which is the right default. Each call into the compiled function starts a process, so it is slower than the TypeScript for arithmetic this small.
