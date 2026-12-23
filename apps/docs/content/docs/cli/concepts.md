# Concepts

The command line is composed of [components](index.md), one for each JoinBud product. Four ideas explain what the commands for an app do: the application root it runs in, the target it builds for, the one analysis it shares with your editor, and the build receipt that later commands trust.

## The pieces

```layers What joinbud runs, and what each part produces
# * joinbud | One native executable
- [Commands](index.md#commands): Finds your app and its target, then starts the right tool
- [Framework checks](check.md): The Rust analysis is built in and needs no other process
- [Language server](lsp.md): The same analysis, for your editor
- [Delta checks](../delta/devtools.md#joinbud-delta-explain): Built in as well
# Runtimes on your PATH | Not part of the app
- Bun: Runs Vite, TypeScript and the Bun bundler
- Node.js: Runs @joinbud/native (24 or later) and the commands of @joinbud/gate
# Your app's own tools | The versions in its node_modules
- [Vite](../vite.md): Runs dev and build unless you choose Bun
- TypeScript: Checks types for joinbud check
- [@joinbud/bun](../bun.md): Bundles with Bun in place of Vite
- [@joinbud/native](../native/index.md): Builds and runs desktop apps
- [@joinbud/gate](../gate/cli.md): Runs joinbud gate with the rules your app uses
# joinbud-compiler | A second native executable
- [Started by the bundler plugin](../compiler.md): The same analysis, one process for the whole build
# Output | What later commands read
- [dist](#the-build-receipt): The web bundle, its manifest and the compiler report
- [.joinbud/native](../native/cli.md#build-output): A new generation for each successful native build
```

`joinbud` does not bundle JavaScript itself. It finds your app, analyzes it, and starts the tools your app already depends on. The analysis is the same one the [Vite](../vite.md) and [Bun](../bun.md) plugins use during a build and the language server uses as you type, so a rule that fails in `check` fails in the editor too.

## Application root

Application commands run in the nearest directory, at or above the current one, that contains a `package.json`. Vite, TypeScript and the `@joinbud/*` tools come from that app's own `node_modules`, or from one above it in a [monorepo](monorepos.md), so two apps on one machine can use different versions. Install dependencies before the first command.

## Targets

The `joinbud` field of `package.json` sets the target: `web` (the default) or `native`. Commands read it and change their behaviour, so you type the same command for both:

| Command              | Web target                                     | Native target                                 |
| -------------------- | ---------------------------------------------- | --------------------------------------------- |
| `dev`                | Vite or Bun dev server with hot reload         | Native window, styles hot-swap, code restarts |
| `check`              | Routes, framework rules, TypeScript            | Native analysis, TypeScript                   |
| `build`              | `check`, then a verified bundle in `dist`      | Analysis, then a new generation of the app    |
| `analyze`            | Sizes and compiler decisions of the last build | Supported elements, classes and imports       |
| `run`                | —                                              | Opens the last native build                   |
| `preview`, `package` | Serve or package `dist`                        | Refused                                       |

See [Targets](index.md#targets) for the flags that override `package.json` for one command.

## Command lifecycle

Every application command starts by finding the application root. Those that depend on the target read it next. `build` goes through every stage and stops at the first one that fails:

```steps What joinbud build does for a web app
# Find the application root | The nearest package.json, at or above the current directory
# Read the target | A --target flag, then joinbud.target in package.json, then web
# Check | The same as joinbud check
- Routes: The contract is written again, if the app has a joinbud.routes.json
- Framework rules: Printed as file:line:column CODE message
- TypeScript: Runs even when the framework rules failed
# Bundle | Vite or Bun, only when the check passed
# Verify | The manifest has an entry, and every file it names exists in dist
```

`check` ends after the third stage. `dev` skips it and goes straight to the bundler, so run `check` yourself or keep your editor open. Both framework and TypeScript errors are printed in one pass, even when the first fails.

## The build receipt

A web build writes a manifest with every chunk and asset, plus the compiler's report of which services it kept and why. [`analyze`](analyze.md), [`preview`](preview.md) and [`package`](package.md) read that receipt instead of guessing, which is why they work the same after a Vite or a Bun build. A native build writes a `manifest.json` in its generation folder, and switches to the new generation only when everything succeeded, so a failed build leaves the previous one runnable.

## Next

- [Basic usage](basic-usage.md): the commands in the order you use them.
- [Commands](index.md#commands): every command and flag.
