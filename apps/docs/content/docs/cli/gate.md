# joinbud gate

Set up feature flags in a project, check, compare and publish their configuration files, and start a server to manage them in the browser.

```sh
joinbud gate init [--json]
joinbud gate <command> [arguments] [--json]
```

`joinbud gate` is the command line of [JoinBud Gate](../gate/index.md). It works in any project, with or without the framework.

## Set up a project

[`joinbud add gate`](features.md) installs `@joinbud/gate`, with the package for your framework, and then runs `init`. To write only the files, run `init` in the directory that should hold the feature flags, usually the one with your `package.json`:

```sh
joinbud gate init
```

It needs nothing installed and writes two files:

| File               | Content                                                                                 |
| ------------------ | --------------------------------------------------------------------------------------- |
| `gate/features.ts` | The [definitions](../gate/definitions.md) of your features, with one example to replace |
| `gate/draft.json`  | A first [configuration](../gate/configuration.md) for `production`, without policies    |

The file is `gate/features.mts` when your `package.json` does not say `"type": "module"`, so that Node loads it as a module anyway. It is `gate/features.mjs` when the directory has no `tsconfig.json` and its `package.json` does not list `typescript`. The project in the draft is the `name` of the `package.json`, else the name of the directory.

`init` then prints the next commands: the installation of `@joinbud/gate` with your package manager, which it recognizes by the lockfile, and the first check and publication. It installs nothing itself and does not change your `package.json`. If one of the files exists, it writes nothing and exits with 1.

## Start the server

```sh
joinbud gate serve
```

This starts [the JoinBud Gate server](../gate/self-hosting.md#the-joinbud-gate-server), with a web console, storage in the file `gate.db` and sign-in. The first start prints a link to create the administrator. It listens on `127.0.0.1:4680`.

| Option               | Purpose                                                                |
| -------------------- | ---------------------------------------------------------------------- |
| `--data <file>`      | Another database file                                                  |
| `--listen <address>` | Another address and port                                               |
| `--public-url <url>` | The address people open. Required when other machines can connect      |
| `--trust-proxy`      | Take the address of callers from `X-Forwarded-For`, which a proxy sets |

[Set up the admin server](../gate/setup.md) continues from here, with the project, keys and your application.

`joinbud gate backup <file>` copies the database while the server runs. `joinbud gate reset-password <name>` prints a link that sets a new password. Both accept `--data`.

## Commands

| Command                               | Purpose                                                  |
| ------------------------------------- | -------------------------------------------------------- |
| `init`                                | Add definitions and a first draft to this directory      |
| [`serve`](#start-the-server)          | Start a server with a web console, storage and sign-in   |
| [`reset-password`](#start-the-server) | Print a link that sets a new password on that server     |
| [`backup`](#start-the-server)         | Copy the database of that server while it runs           |
| [`validate`](../gate/cli.md#validate) | Check a configuration against the definitions            |
| [`explain`](../gate/cli.md#explain)   | Show how one decision is made                            |
| [`diff`](../gate/cli.md#diff)         | List changed policies, and rollouts that move people     |
| [`simulate`](../gate/cli.md#simulate) | List the decisions that change for given contexts        |
| [`publish`](../gate/cli.md#publish)   | Validate a draft and put it into effect                  |
| [`rollback`](../gate/cli.md#rollback) | Publish the policies of an earlier revision again        |
| [`stale`](../gate/cli.md#stale)       | List features that are due for review or removal         |
| [`doctor`](../gate/cli.md#doctor)     | Check the JavaScript runtime and whether you can publish |
| [`generate`](../gate/cli.md#generate) | Print the definitions as canonical JSON                  |

The [Gate command line](../gate/cli.md) guide describes the arguments of each command, the files and the use in continuous integration.

## Behaviour

`init`, `serve`, `reset-password` and `backup` are part of the `joinbud` executable. The other commands run inside the project's own `@joinbud/gate`, so they follow the rules of the version your application uses. They look for it in the current directory and those above it, and need Node or Bun on your `PATH`.

File arguments are relative to the current directory.

## Examples

```sh
joinbud gate init
npm install @joinbud/gate
joinbud gate validate gate/features.ts gate/draft.json
joinbud gate publish gate/features.ts gate/draft.json --to gate/live.json --expect 0
```

A `.ts` file needs a runtime that loads TypeScript, such as Node 22.18 or later. `joinbud gate doctor` tells whether yours does.

## Exit status

0 on success, 1 when a check failed or an operation was refused, 2 for wrong usage.
