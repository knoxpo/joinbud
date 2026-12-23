# Plugins

Joinbud's packages run as plain JavaScript with no build step beyond TypeScript. Plugins add what only a build can do: a typed route contract checked at build time, compiled components, analysis of unused services, hot service replacement, Rust functions you can import, and the same diagnostics in your editor. They all use one analysis written in Rust, so the bundler, the CLI and the editor never disagree. The plugins run it through a native program, `joinbud-compiler`; the `joinbud` command has it built in.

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

```layers One analysis behind the bundler, the CLI and the editor
# Where you meet it | Each of these runs the same Rust code
- [Vite plugin](vite.md): The default. Adds Fast Refresh and hot replacement
- [Bun plugin](bun.md): The same compiler inside Bun's bundler and development server
- [joinbud check](cli/check.md): Routes, framework rules and TypeScript in one command
- [Editor](editors/index.md): Diagnostics and completions while you type
# * Joinbud's Rust analysis | Reads your source and never runs it
- [Routes](compiler.md#route-generation): Writes a typed contract from your route declarations
- [Components](compiler.md#compiled-components): Compiles the ones marked 'use joinbud' to read signals without explicit hooks
- [Services](compiler.md#provider-analysis): Finds the ones that nothing uses
- [Rust functions](compute.md): Generates TypeScript bindings for the ones you export
# What a production build leaves | Read later by joinbud analyze, preview and package
- [Bundle and manifest](cli/build.md): The files in dist, with a list of every chunk and asset
- [Compiler report](cli/analyze.md): Each decision with its reason
- [WebAssembly module](compute.md#what-the-build-does): Only the Rust functions that the bundle calls
```

1. **Routes.** Before bundling, the compiler reads your route declarations and writes a typed contract. Your editor and `joinbud check` read the same file.
2. **Transforms.** Components marked `'use joinbud'` are compiled to read signals without explicit hooks.
3. **Providers.** In a production build the compiler reports which services are used and which can be dropped.
4. **Compute.** Listed Rust crates become imports with generated TypeScript types.
5. **Receipt.** The build writes a manifest and the compiler report, which the CLI verifies and reads later.

## In development

::demo tools-save Simulated: choose what you edit under the Vite development server, with or without a mistake, and see what the page shows, what it keeps and what is left for you to do. Of these edits only a change of routes needs a reload, and you decide when.

A service is replaced in place only when it is registered for it; see [Hot service replacement](compiler.md#hot-service-replacement). Without that, Vite treats it as any other module: it updates the components that import it, or reloads the page. With Bun, a route edit reloads the page. See [Choosing a bundler](vite.md#choosing-a-bundler).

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
