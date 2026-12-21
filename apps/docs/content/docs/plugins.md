# Plugins

Joinbud's packages run as plain JavaScript with no build step beyond TypeScript. Plugins add what only a build can do: a typed route contract checked at build time, compiled components, analysis of unused services, hot service replacement, Rust functions you can import, and the same diagnostics in your editor. They all drive one Rust program, `joinbud-compiler`, so the bundler, the CLI and the editor never disagree.

## Which one you need

| You want                                         | Use                                                | Install                                                     |
| ------------------------------------------------ | -------------------------------------------------- | ----------------------------------------------------------- |
| The default web setup, with Fast Refresh and HMR | [Vite plugin](vite.md), `@joinbud/vite`            | `@joinbud/vite @joinbud/compiler vite @vitejs/plugin-react` |
| One tool for install, test and bundle            | [Bun plugin](bun.md), `@joinbud/bun`               | `@joinbud/bun @joinbud/compiler`                            |
| To know what the compiler does to your code      | [Compiler](compiler.md)                            | Comes with either plugin                                    |
| To call Rust from TypeScript                     | [Rust compute](compute.md), `@joinbud/compute`     | A Rust toolchain and the `compute` option                   |
| Decorators on plain functions                    | [Decorators](decorators.md), `@joinbud/decorators` | `@joinbud/decorators`; any Vite or Bun project              |
| Diagnostics and completions while you type       | [Editors](editors/index.md)                        | The `joinbud` CLI and an editor extension                   |

`joinbud create` writes the Vite setup for you. Pick Bun with `--bundler bun` or `"joinbud": { "bundler": "bun" }` in `package.json`.

## Installation

For an app created by `joinbud create`, nothing is left to install. To add Joinbud to an existing Vite app:

::pm add -D @joinbud/vite @joinbud/compiler

Then add `joinbud()` before the React plugin in `vite.config.ts`; see [Configure](vite.md#configure). For Bun, see [Install](bun.md#install).

## How a build flows

```mermaid
flowchart LR
  Source["your TypeScript and TSX"] --> Plugin["Vite or Bun plugin"]
  Plugin <-->|one file at a time| Compiler["joinbud-compiler"]
  Compiler --> Routes[".joinbud/routes.ts route contract"]
  Compiler --> Components["compiled components"]
  Compiler --> Providers["provider analysis report"]
  Crates["Rust compute crates"] --> Bindings["typed bindings and a WebAssembly module"]
  Plugin --> Bundle["bundle and manifest in dist"]
  Routes --> Bundle
  Components --> Bundle
  Bindings --> Bundle
  Providers --> Receipt["build receipt"]
  Bundle --> Receipt
  Receipt --> CLI["joinbud analyze, preview, package"]
```

1. **Routes.** Before bundling, the compiler reads your route declarations and writes a typed contract. Your editor and `joinbud check` read the same file.
2. **Transforms.** Components marked `'use joinbud'` are compiled to read signals without explicit hooks.
3. **Providers.** In a production build the compiler reports which services are used and which can be dropped.
4. **Compute.** Listed Rust crates become imports with generated TypeScript types.
5. **Receipt.** The build writes a manifest and the compiler report, which the CLI verifies and reads later.

## In development

```mermaid
sequenceDiagram
  actor You
  participant Dev as Vite dev server
  participant Compiler as joinbud-compiler
  participant Browser
  You->>Dev: save routes.ts
  Dev->>Compiler: analyze the changed file
  Compiler-->>Dev: new route contract
  Dev->>Browser: update routes without a reload
  You->>Dev: save cart-service.ts
  Dev->>Browser: replace the service, keep the rest of the app
```

With Vite, route edits and service edits apply without a page reload. With Bun, a route edit reloads the page. See [Choosing a bundler](vite.md#choosing-a-bundler).

## Basic usage

```ts
// vite.config.ts
import { joinbud } from '@joinbud/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [joinbud({ routes: true, transforms: true }), react()],
  build: { manifest: true },
});
```

Run it through the CLI so the compiler always matches your CLI version:

```sh
joinbud dev
joinbud build
```

## Next

- [Vite plugin](vite.md) and [Bun plugin](bun.md): every option.
- [Compiler](compiler.md): route generation, transforms and provider analysis.
- [Rust compute](compute.md): when Rust helps and when it does not.
