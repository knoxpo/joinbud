# joinbud create

Create a new application.

```sh
joinbud create <directory> [--target web|native] [--link | --packages DIR]
```

::demo tools-create Simulated: compose the command from what you are building and where the packages come from, and see the package.json it writes. The registry is the default, --target native selects a desktop app, and a directory name with a space or a dot is refused.

## Flags

| Flag                   | Effect                                                                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `--target web\|native` | The kind of app to scaffold. Defaults to `web`                                                                              |
| `--packages DIR`       | Copy local package archives (`joinbud-<name>-<version>.tgz`) from `DIR` into `.joinbud/packages` and depend on them         |
| `--link`               | Depend on `link:@joinbud/<name>`, the packages registered by a [development install](../installation.md#development-builds) |

## Behaviour

Creates the directory with a counter application, a route file, a test, a benchmark script and Vite and TypeScript configuration. It also writes `AGENTS.md`, the [agent guide](../agents.md) for coding agents that work in the project. See the [quick start](../quick-start.md#project-layout) for the layout.

The directory name must contain only letters, digits, dashes and underscores, and must not exist yet: `create` never modifies an existing directory. The project is written to a temporary sibling directory first and moved into place only when it is complete.

By default, the `@joinbud/*` dependencies use a `^` range matching the CLI version. `--packages` and `--link` change where packages come from. Inside a development install, `create` links packages automatically.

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
joinbud create my-app
joinbud create my-desk --target native
joinbud create my-app --packages ../joinbud/dist/packages
```

## Exit status

0 when the project was written. Non-zero when the name is invalid, the directory exists or a file could not be written; nothing is left behind.
