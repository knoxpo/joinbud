# joinbud init, add, remove and update

Add JoinBud features to an existing project, remove them, or move them to another version.

```sh
joinbud init [feature]... [options]
joinbud add [feature]... [options]
joinbud remove [feature]... [options]
joinbud update [options]
```

Without a feature, the command shows a list to choose from. `joinbud add` and `joinbud project add` are the same command.

## Features

| Feature      | Adds                                                                                                           | Needs   |
| ------------ | -------------------------------------------------------------------------------------------------------------- | ------- |
| `gate`       | [Feature flags](../gate/index.md), with the package for React, Vue, Svelte or Angular if your project uses one | Nothing |
| `delta`      | [Signals and collections](../delta/index.md), with the package for React, Preact, Vue or Angular               | Nothing |
| `forms`      | [Forms](../forms/index.md), with `@joinbud/react`                                                              | React   |
| `router`     | [Routing](../routing/index.md), with `@joinbud/react` if your project uses React                               | Nothing |
| `di`         | [Services](../dependency-injection/index.md), with `@joinbud/react` if your project uses React                 | Nothing |
| `resource`   | [Async data](../resources/index.md)                                                                            | Nothing |
| `compute`    | [Rust compute](../compute.md)                                                                                  | Nothing |
| `decorators` | [Decorators on functions](../decorators.md)                                                                    | Nothing |
| `workspace`  | [Panes and tabs](../workspaces.md)                                                                             | Nothing |
| `devtools`   | [Inspection in development](../compiler.md#hot-service-replacement), as a development dependency               | Nothing |

In a project that uses `@joinbud/react`, `delta` needs no package of its own for React.

## Flags

| Flag               | Effect                                                                        |
| ------------------ | ----------------------------------------------------------------------------- |
| `--yes`            | Run the plan without asking                                                   |
| `--dry-run`        | Show the plan and change nothing                                              |
| `--json`           | Print one JSON report. It never asks, so add `--yes` or `--dry-run`           |
| `--packages <dir>` | For `init` and `add`: use local package archives, as in `create`              |
| `--project <name>` | Choose a project of a [monorepo](monorepos.md). This works with every command |

## Behaviour

Every command shows a plan first and asks before it runs:

```text
  Add gate to @acme/web (apps/web)

    pnpm add @joinbud/gate@^0.4.0 @joinbud/gate-react@^0.4.0
    joinbud gate init  writes definitions and a first draft into gate/
```

The packages are changed by your own package manager. `joinbud` reads which one it is from the `packageManager` field or the lockfile, and uses npm when there is neither. If the installation fails, no further file is written.

**`init`** does the same as `add`. In a directory without a `package.json`, it starts [`create`](create.md) instead.

**`add`** installs the packages, then writes the first files of `gate` and `forms` with [`joinbud gate init`](gate.md) and [`joinbud forms init`](forms.md). It skips files that exist. It does not edit your source code or bundler configuration: when a feature needs a setting there, the command prints it.

**`remove`** uninstalls the packages of a feature. A package that another feature needs stays, and the plan says why. The plan also lists the files that still import the packages. Your files stay as they are.

**`update`** moves every `@joinbud/*` package to the version of the CLI, because they share one version. It leaves `workspace:`, `catalog:`, `link:` and `file:` versions alone and names them. If a package is newer than the CLI, it stops and prints how to update the CLI.

## Examples

```sh
joinbud add
joinbud add gate forms
joinbud add gate --project web --yes
joinbud remove gate --dry-run
joinbud update --all --yes
```

## Exit status

0 on success, 1 when nothing could be changed or an installation failed, 2 for wrong usage. Without a terminal and without `--yes`, the command prints its plan, changes nothing and exits with 2. Esc and Ctrl+C exit with 130.
