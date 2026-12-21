# Concepts

Four ideas explain what every `joinbud` command does: the application root it runs in, the target it builds for, the one analysis it shares with your editor, and the build receipt that later commands trust.

## The pieces

```mermaid
flowchart LR
  CLI["joinbud"] --> Compiler["joinbud-compiler: Rust analysis"]
  CLI --> Tools["your app's Bun, TypeScript and Vite"]
  CLI --> Native["@joinbud/native on Node.js 24"]
  Compiler --> Plugin["Vite or Bun plugin"]
  Compiler --> LSP["joinbud lsp in your editor"]
  Plugin --> Dist["dist and the build receipt"]
  Native --> Generation[".joinbud/native generation"]
```

`joinbud` does not bundle JavaScript itself. It finds your app, checks the toolchain, runs the compiler, and starts the tools your app already depends on. The compiler is the same one the [Vite](../vite.md) and [Bun](../bun.md) plugins call during a build and the language server calls as you type, so a rule that fails in `check` fails in the editor too.

## Application root

Application commands run in the nearest directory, at or above the current one, that contains a `package.json`. Every tool is started from that app's own `node_modules`, so two apps on one machine can use different versions. Install dependencies before the first command.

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

Every application command follows the same steps, and stops at the first one that fails:

```mermaid
flowchart TD
  Start["joinbud command"] --> Root["find the application root"]
  Root --> Target["read the target from package.json"]
  Target --> Handshake["start joinbud-compiler"]
  Handshake --> Analyze["analyze routes, providers and rules"]
  Analyze --> Ok{"errors?"}
  Ok -->|yes| Report["print file:line:column CODE message, exit non-zero"]
  Ok -->|no| Tool["run Vite, Bun, tsc or @joinbud/native"]
  Tool --> Verify["verify the output"]
  Verify --> Done["exit 0"]
```

`check` stops after reporting; `build` continues to the bundler only when `check` passes, then verifies that every file the manifest names exists. Both framework and TypeScript errors are printed in one pass, even when the first fails.

## The build receipt

A web build writes a manifest with every chunk and asset, plus the compiler's report of which services it kept and why. [`analyze`](analyze.md), [`preview`](preview.md) and [`package`](package.md) read that receipt instead of guessing, which is why they work the same after a Vite or a Bun build. A native build writes a `manifest.json` in its generation folder, and switches to the new generation only when everything succeeded, so a failed build leaves the previous one runnable.

## Next

- [Basic usage](basic-usage.md): the commands in the order you use them.
- [Commands](index.md#commands): every command and flag.
