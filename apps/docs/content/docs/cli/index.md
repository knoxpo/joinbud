# CLI

The `joinbud` executable is the one command line for every JoinBud product. Each product is a component with commands of its own: `joinbud <component> <command>`. For an app, web or desktop, it scaffolds projects, runs the development loop, checks framework rules and TypeScript in one pass, builds and verifies production output, packages a deployable server and serves the same diagnostics to your editor. It is a native binary, installed with a second one, `joinbud-compiler`, that the bundler plugins use. It starts the Bun, TypeScript and Vite your app already depends on.

```layers joinbud <component> <command>
# * app | Web and desktop apps. The word app is optional
- [create, dev, check, test, build, preview, analyze, bench, package, doctor](#commands): joinbud dev is short for joinbud app dev
# project | JoinBud features in any project. The word project is optional
- [init, add, remove, update](features.md): joinbud add is short for joinbud project add
# Parts of an app | Used inside a project
- [routes](routes.md): generate, check, inspect
- [forms](forms.md): init, add
- [native](../native/cli.md): dev, check, build, analyze, run, doctor, server build, server run
- [compute](compute.md): check, inspect, build
# Products that work alone | In any project, with or without the framework
- [delta](../delta/devtools.md#joinbud-delta-explain): explain
- [gate](gate.md): init, serve, reset-password, backup, validate, explain, diff, simulate, publish, rollback, stale, doctor, generate
```

## The menu

`joinbud` alone opens a menu with what you can do in the current directory: create an application, start it, add or remove a feature, update, or check the machine. Every entry is an ordinary command, shown beside it.

Questions appear only in a terminal. They never appear when `CI` or `JOINBUD_NO_INPUT` is set, or with `--yes` or `--json`. Everything a command asks can be given as an argument. Esc and Ctrl+C leave without a change. A long list scrolls. When you choose one entry from it, type to filter.

## Help

Help works at every level, inside a project or not:

```sh
joinbud help
joinbud gate --help
joinbud gate publish --help
```

[Tab completion](completion.md) suggests commands, options, features and projects while you type. A mistyped name gets a suggestion: `joinbud gate valdate` answers `Did you mean joinbud gate validate?`.

## The commands of an app

```layers In the order you meet them
# Start | Once for each app
- [create](create.md): Writes a web or native app into a new directory
- [doctor](doctor.md): Says what is missing on this machine
- [init, add, remove, update](features.md): Changes the JoinBud features of a project
# * Develop | Every day
- [dev](dev.md): Runs the app and updates it as you save
- [check](check.md): Generates routes, then checks framework rules and TypeScript
- [test and bench](test.md): Run the scripts of your package.json
- [routes](routes.md): Writes or verifies the route contract
- [forms](forms.md): Copies form widgets that you can edit into the app
- [compute](compute.md): Checks, inspects or links Rust crates
# Build | For production
- [build](build.md): Writes a verified bundle, or a native app
- [analyze](analyze.md): Explains what is in the build and why
- [preview](preview.md): Serves a web build on this machine
- [run](run.md): Opens the last native build
# Ship | For web apps and native APIs
- [package](package.md): Puts a web build into a standalone Bun server
- [server](server.md): Builds and runs an HTTP server for native API handlers
```

## Start here

| Step                              | Read                                                                  |
| --------------------------------- | --------------------------------------------------------------------- |
| Install it                        | [Installing the CLI](installation.md)                                 |
| Understand what each command does | [Concepts](concepts.md): application root, targets, command lifecycle |
| Use it on a real app              | [Basic usage](basic-usage.md): create, develop, check, build, ship    |
| Look up a command                 | The table below                                                       |

## Commands

| Command                                                               | Purpose                                                       |
| --------------------------------------------------------------------- | ------------------------------------------------------------- |
| [`joinbud create`](create.md)                                         | Create a new web or native application                        |
| [`joinbud init`, `add`, `remove`, `update`](features.md)              | Add, remove and update features                               |
| [`joinbud dev`](dev.md)                                               | Start the development server or the native development loop   |
| [`joinbud check`](check.md)                                           | Generate routes, check framework rules and run TypeScript     |
| [`joinbud test`, `joinbud bench`](test.md)                            | Run the `test` or `bench` script from `package.json`          |
| [`joinbud routes generate \| check \| inspect`](routes.md)            | Write or verify the saved route contract                      |
| [`joinbud forms init \| add`](forms.md)                               | Copy editable Form UI widgets into the app                    |
| [`joinbud compute check \| inspect \| build`](compute.md)             | Check, inspect or link Rust compute crates                    |
| [`joinbud build`](build.md)                                           | Check, then build for production                              |
| [`joinbud preview`](preview.md)                                       | Serve the web production build                                |
| [`joinbud native <command>`](../native/cli.md)                        | Run a command with the native target                          |
| [`joinbud delta explain`](../delta/devtools.md#joinbud-delta-explain) | Find mistakes in Delta code                                   |
| [`joinbud gate <command>`](gate.md)                                   | Set up feature flags, check and publish configurations        |
| [`joinbud run`](run.md)                                               | Open the last native build                                    |
| [`joinbud package --target bun`](package.md)                          | Stage a standalone Bun server for the production build        |
| [`joinbud server build \| run`](server.md)                            | Build and run the native HTTP server                          |
| [`joinbud analyze`](analyze.md)                                       | Report production assets, compiler decisions or native checks |
| [`joinbud doctor`](doctor.md)                                         | Check the machine, the workspace and the project              |
| [`joinbud completion <shell>`](completion.md)                         | Print a script for Tab completion                             |
| [`joinbud lsp --stdio`](lsp.md)                                       | Run the language server                                       |
| [`joinbud --version`, `joinbud --help`](version.md)                   | Print version information or a usage summary                  |

The commands of `app` and `project` need no component name: `joinbud build` and `joinbud app build` are the same command, and so are `joinbud add` and `joinbud project add`. `joinbud run` and `joinbud server` are short for `joinbud native run` and `joinbud native server`.

## Output and exit codes

Results go to stdout and errors to stderr. Commands that take `--json` print one JSON value to stdout.

| Exit code | Meaning                                                          |
| --------- | ---------------------------------------------------------------- |
| 0         | Success                                                          |
| 1         | A check failed, a tool failed or an operation was refused        |
| 2         | Wrong usage: an unknown command or option, or a missing argument |
| 130       | You left a question with Esc or Ctrl+C                           |

`dev` and `preview` hand over to the development server, so its exit code is the result. With `--json`, the commands of `gate` also print their errors as JSON.

## The application root

Application commands run in the nearest directory, at or above the current one, that contains a `package.json`. They start Bun, TypeScript and Vite from the application's own `node_modules`, or one above it, so install dependencies first with your package manager, for example `npm install` or `bun install`. Bun must be on your `PATH`; see [Requirements](../installation.md#requirements).

In a [monorepo](monorepos.md), `--project <name>` chooses the project for any command, and `--all` runs `check`, `test`, `build`, `doctor` or `update` in every one.

## Targets

An application has a target: `web`, the default, or `native`, a [JoinBud Native](../native/index.md) desktop app. The target is read from the `joinbud` field of `package.json`, which `joinbud create --target native` writes:

```json
{
  "joinbud": { "target": "native", "entry": "src/App.tsx" }
}
```

`entry` is the file that default-exports the app's React component. An optional `nativeModule` names a TypeScript module to compile to Rust; see [Rust modules](../native/rust-modules.md).

`dev`, `build`, `check`, `analyze`, `run`, `doctor` and `lsp` follow the target, and `preview` and `package` refuse a native app, so a native app needs no flag. Pass `--target web` or `--target native` to override `package.json` for one command (`joinbud native dev` is short for `joinbud dev --target native`), and `--entry FILE` or `--native-module <file.ts>` to override the native entry or module. `--native-module` with the web target is an error. `--bundler` applies to the web target only; combining it with the native target is an error. Native commands delegate to the `@joinbud/native` package installed in the app and run it with Node.js 24. Each command page has a **Native target** section where the behaviour differs.

## Environment variables

| Variable                             | Read by             | Effect                                                                                                                                                                                                                |
| ------------------------------------ | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `JOINBUD_COMPILER`                   | CLI                 | Path to `joinbud-compiler`. Defaults to the file next to the `joinbud` executable. The CLI passes the resolved path to every Bun process it starts, and the bundler plugins read it when no `binary` option is given. |
| `JOINBUD_DEV_ROOT`                   | `joinbud create`    | Set by a development install; makes `create` link packages as with `--link`                                                                                                                                           |
| `JOINBUD_NO_INPUT`, `CI`             | CLI                 | Never ask a question                                                                                                                                                                                                  |
| `HOST`, `PORT`                       | Packaged Bun server | Listening address, default `127.0.0.1` and `3000`                                                                                                                                                                     |
| `JOINBUD_VERSION`, `JOINBUD_INSTALL` | Install script      | Release to install and install prefix; see [Installation](../installation.md)                                                                                                                                         |

Native apps also read the window and build variables listed in [Native command line](../native/cli.md#environment-variables).
