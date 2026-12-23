# Monorepos

`joinbud` reads the workspaces of npm, pnpm, Yarn and Bun, so one repository can hold several JoinBud projects next to other packages.

## Which project a command runs in

| Where you are                | What happens                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------ |
| Inside a package             | The command runs in that package                                                           |
| At the root of the workspace | The command asks which project you mean. A root that uses JoinBud itself is taken directly |
| Anywhere, with `--project`   | The command runs in the project you name                                                   |

```sh
joinbud dev --project web
joinbud check --project @acme/admin
joinbud add gate --project apps/admin
```

`--project` takes the name of the package, its name without the scope, or its directory. It works with every command and changes to the directory of the project first, so relative file arguments start there. `--project .` means the current directory.

Without a terminal, such as in continuous integration, nobody can be asked. A command at the root then lists the projects and exits with 2.

## Every project at once

```sh
joinbud check --all
joinbud test --all
joinbud build --all
joinbud doctor --all
joinbud update --all --yes
```

`--all` runs the command in each package that depends on JoinBud, one after another in the order of their directories. It continues after a failure, ends with a summary, and exits with 1 when one failed. `test` includes only the projects with a `test` script.

It does not cache results or sort projects by their dependencies. Use Turborepo or Nx for that, with `joinbud check` and `joinbud build` as the scripts of your packages.

## How the workspace is found

The workspace is the nearest directory, at or above the current one, with a `pnpm-workspace.yaml` that lists `packages`, or with `workspaces` in its `package.json`. The patterns can contain `*` and `**`, and exclude packages with `!`. Braces such as `{apps,libs}/*` are not supported.

Vite, TypeScript and the `@joinbud/*` packages are found in the project's own `node_modules` or in one above it, up to the root of the workspace, where npm, Yarn and Bun often install them.

## Create a project in a workspace

```sh
joinbud create apps/shop
```

[`create`](create.md) then uses the package manager of the workspace. If no pattern covers the new directory, it says so, and you add the path yourself.
