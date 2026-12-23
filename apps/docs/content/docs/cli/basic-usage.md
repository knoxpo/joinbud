# Basic usage

This page takes one web app from an empty folder to a server you can deploy, using each command in the order you meet it. The native equivalents are at the end.

## Create

```sh
joinbud create my-app
cd my-app
bun install
```

Type `joinbud create` alone to be asked for each choice instead. [`create`](create.md) writes a counter app, a route file, a test, Vite and TypeScript configuration, and `AGENTS.md`. It never touches an existing directory.

## Develop

```sh
joinbud dev
```

[`dev`](dev.md) starts Vite with the compiler plugin. Editing a component replaces it and keeps its state; after a route edit the page asks you to reload. See [what happens when you save](../plugins.md#in-development).

## Add a feature

```sh
joinbud add gate
```

[`add`](features.md) shows which packages it installs and which files it writes, then asks. Without a name, it lists the features. `joinbud remove` and `joinbud update` work the same way.

## Check as you go

```sh
joinbud check
```

[`check`](check.md) regenerates the route contract, runs the framework rules and TypeScript, and prints every error as `file:line:column CODE message`. Run it after each change; your editor shows the same findings through [`joinbud lsp`](lsp.md).

## Test

```sh
joinbud test
```

[`test`](test.md) runs the `test` script from `package.json`.

## Build and look

```sh
joinbud build
joinbud analyze
joinbud preview
```

[`build`](build.md) checks, bundles into `dist` and verifies the result. [`analyze`](analyze.md) lists each file with its size and why it is included. [`preview`](preview.md) serves the build locally.

## Ship

```sh
joinbud package --target bun --out release
cd release
bun server.ts
```

[`package`](package.md) copies the build into a standalone Bun server that serves your files and falls back to `index.html` for client-side routes.

## The same loop for a desktop app

```sh
joinbud create my-desk --target native
cd my-desk
bun install --ignore-scripts
joinbud doctor     # Node.js 24, Rust, graphics toolchain
joinbud dev        # opens the window and watches
joinbud check      # native analysis and TypeScript
joinbud build      # a new generation under .joinbud/native
joinbud run        # opens the last build
```

See [how a native app works](../native/how-it-works.md) for what each step does inside.

## Other JoinBud products

Delta and Gate work in projects that use nothing else from JoinBud, and so do their commands:

```sh
joinbud delta explain src/invoice.ts
joinbud gate validate features.json draft.json
```

See [`joinbud delta explain`](../delta/devtools.md#joinbud-delta-explain) and [`joinbud gate`](../gate/cli.md).

## When something is wrong

```sh
joinbud doctor
```

[`doctor`](doctor.md) lists every problem of this machine and project, with a fix for each. `joinbud doctor --editor` explains why an editor extension does not start.
