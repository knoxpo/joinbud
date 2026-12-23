# joinbud create

Create a new application.

```sh
joinbud create [directory] [--target web|native] [--with FEATURES] [--install] [--link | --packages DIR]
```

::demo tools-create Simulated: compose the command from what you are building and where the packages come from, and see the package.json it writes. The registry is the default, --target native selects a desktop app, and a directory name with a space or a dot is refused.

## Flags

| Flag                   | Effect                                                                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `--target web\|native` | The kind of app to scaffold. Defaults to `web`                                                                              |
| `--with FEATURES`      | Install, and add these [features](features.md), separated by commas: `--with gate,forms`                                    |
| `--install`            | Install the dependencies                                                                                                    |
| `--packages DIR`       | Copy local package archives (`joinbud-<name>-<version>.tgz`) from `DIR` into `.joinbud/packages` and depend on them         |
| `--link`               | Depend on `link:@joinbud/<name>`, the packages registered by a [development install](../installation.md#development-builds) |

## Behaviour

Without a directory, `create` asks for the name, the kind of application, the features to add and whether to install. In a script, where nobody can answer, it needs the directory and exits with 2 without it.

It creates the directory with a counter application, a route file, a test, a benchmark script and Vite and TypeScript configuration. It also writes `AGENTS.md`, the [agent guide](../agents.md) for coding agents that work in the project. See the [quick start](../quick-start.md#project-layout) for the layout.

The directory name must contain only letters, digits, dashes and underscores, and must not exist yet: `create` never modifies an existing directory. The project is written to a temporary sibling directory first and moved into place only when it is complete.

By default, the `@joinbud/*` dependencies use a `^` range matching the CLI version. `--packages` and `--link` change where packages come from. Inside a development install, `create` links packages automatically.

`create` installs nothing unless you ask it to, and prints the next commands. In a [monorepo](monorepos.md) it uses the package manager of the workspace, and tells you when the workspace does not include the new directory.

## Native target

`joinbud create my-app --target native` scaffolds a [JoinBud Native](../native/index.md) desktop app instead. Its `package.json` records the target and the entry, so later commands need no flag:

```json
{
  "joinbud": { "target": "native", "entry": "src/App.tsx" }
}
```

Add `"nativeModule": "src/subtotal.ts"` to the same object to compile one module to Rust; see [Rust modules](../native/rust-modules.md). See [Targets](index.md#targets).

## Examples

```sh
joinbud create
joinbud create my-app
joinbud create my-app --with gate,forms
joinbud create my-desk --target native
joinbud create my-app --packages ../joinbud/dist/packages
```

## Exit status

0 when the project was written. Non-zero when the name is invalid, the directory exists or a file could not be written; nothing is left behind. When the installation fails, the exit status is non-zero too, and the new project stays.
