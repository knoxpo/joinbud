# Quick start

This guide creates a small counter application, runs it in development, edits it and builds it for production. You need the `joinbud` CLI and Bun 1.4 or later: the CLI's application commands run through Bun, and a new project pins Bun as its package manager in `packageManager`. See [Installation](installation.md). To add Joinbud to an existing project with npm, pnpm or Yarn instead, see [Add packages to a project](installation.md#add-packages-to-a-project).

## Create an application

```sh
joinbud create my-app
cd my-app
```

Install the dependencies with your package manager:

::pm install

A new project pins Bun in the `packageManager` field of `package.json`. npm and Bun install as is. pnpm and Corepack's Yarn refuse a project pinned to another package manager, so delete that line before you install with them. The CLI still runs the app through Bun either way.

Then start the development server:

```sh
joinbud dev
```

`joinbud create` writes a new directory and never touches an existing one: if `my-app` already exists, the command stops with an error. The directory name becomes the package name, so use letters, digits, dashes and underscores.

The new project depends on `@joinbud/delta`, `@joinbud/di`, `@joinbud/react` and `@joinbud/router`, with `@joinbud/vite` and `@joinbud/compiler` as development dependencies. Their version range matches your CLI version.

`joinbud dev` starts the Vite development server with the Joinbud plugin and prints the local URL. Open it to see the counter. Arguments after `dev` go to Vite, so `joinbud dev --port 4000` works as expected.

## Project layout

```text
my-app/
├── AGENTS.md             # how coding agents should write Joinbud code
├── index.html            # Vite entry document
├── joinbud.routes.json   # route generation config: {"entry":"src/routes.ts"}
├── package.json          # test and bench scripts, pinned dependencies
├── tsconfig.json
├── vite.config.ts        # joinbud() plugin before the React plugin
├── src/
│   ├── main.tsx          # mounts the React app
│   ├── counter.ts        # a signal and an action
│   ├── routes.ts         # defineRoutes([...])
│   └── style.css
├── tests/
│   └── counter.test.ts   # bun test
└── scripts/
    └── bench.ts          # a small signal benchmark
```

The first `joinbud dev` or `joinbud check` also writes `.joinbud/routes.ts`, the saved route contract generated from `src/routes.ts`. It is listed in `.gitignore` because the tools regenerate it.

The state lives in `src/counter.ts`. It keeps a writable signal private and exports a read-only view plus a function that changes it:

```ts
import { signal } from '@joinbud/delta';

const value = signal(0);
export const count = value.asReadonly();
export function increment() {
  value.update((previous) => previous + 1);
}
```

`src/main.tsx` reads that signal with `useSignalValue` from `@joinbud/react`, so the button re-renders only when `count` changes.

## Make a first edit

With `joinbud dev` running, change `increment` to count in steps of two:

```ts
export function increment() {
  value.update((previous) => previous + 2);
}
```

Save the file and the browser picks up the change while the server keeps running. An edit in `src/style.css` is applied without a reload. An edit in `src/main.tsx` or `src/counter.ts` reloads the page, so the count starts at 0 again. Once you move a component into a file that exports only components, React Fast Refresh replaces it and keeps its state. See [what happens when you save](plugins.md#in-development).

To try the router, add a route to `src/routes.ts`:

```ts
import { defineRoutes } from '@joinbud/router';
export const routes = defineRoutes([
  { id: 'home', path: '' },
  { id: 'about', path: 'about' },
]);
```

The Vite plugin regenerates `.joinbud/routes.ts` on save, and the page shows a notice that asks you to reload. Read [Routing](routing/index.md) to render routes with outlets and links.

## Check, test and build

Stop the development server and run the rest of the loop:

```sh
joinbud check
joinbud test
joinbud build
joinbud preview
```

| Command           | What it does                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------------------- |
| `joinbud check`   | Regenerates the route contract, checks the framework graph and runs TypeScript with `--noEmit` |
| `joinbud test`    | Runs the `test` script in `package.json` (`bun test tests` in a new project)                   |
| `joinbud build`   | Runs `check`, builds with Vite into `dist` and verifies the build manifest and assets          |
| `joinbud preview` | Serves the built `dist` directory                                                              |

To ship the build as a small self-contained Bun server, package it:

```sh
joinbud package --target bun
cd joinbud-bun
bun server.ts
```

The packaged server listens on `127.0.0.1:3000` by default and reads `HOST` and `PORT` from the environment.

## Next steps

- Learn how [signals](signals/index.md) track reads and schedule effects.
- Organize state into services with [dependency injection](dependency-injection/index.md) and use them in [React](react.md).
- See every command and flag in the [CLI reference](cli/index.md).
- Install the [editor extension](editors/index.md) for VS Code or Zed.
