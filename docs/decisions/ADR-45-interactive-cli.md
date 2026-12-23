# ADR-45: Interactive command line, features and monorepos

- Status: Accepted (built and tested)
- Scope: `crates/joinbud-cli`
- Source: a request for a command line like those of Next.js, Angular and Flutter

## Decision

**One table still describes every command.** Dispatch, help, suggestions and Tab completion read `COMPONENTS` in `components.rs`. The scripts that `joinbud completion` prints contain no command names. They call the hidden command `joinbud __complete`, so they do not become outdated.

**One table describes the features.** `FEATURES` in `features.rs` has the packages, framework adapters, required peers and setup command of each feature. `init`, `add`, `remove`, `create --with`, completion and `doctor` read it.

**Every change is a plan first.** `add`, `remove` and `update` build the full list of commands, show it, ask and then run it. `--dry-run` stops after the plan. The project's own package manager changes `package.json` and the lockfile. `joinbud` never edits source code or bundler configuration.

**Questions are optional.** `prompt.rs` is the only file that asks. It refuses without a terminal, and with `CI`, `JOINBUD_NO_INPUT`, `--yes` or `--json`. Each answer can be given as an argument. A command that misses one exits with 2.

**A project is a directory.** `--project` finds the package and changes to its directory before dispatch, so every command supports it without code of its own. `--all` starts the same command once for each project.

**All `@joinbud/*` packages move together.** They share one version with the CLI, so `update` takes no version and `doctor` compares with the version of the CLI. Neither asks a registry.

## Alternatives

- Prompts on the standard library: it has no raw terminal input, and Windows needs separate code. `cliclack` is one dependency.
- Generated completion scripts with all names: faster by one process, but outdated after each update.
- A YAML parser for `pnpm-workspace.yaml`: only the `packages` list is needed, so a few lines read it.
- Ordering and caching of projects: Turborepo and Nx do it.

## Evidence

`crates/joinbud-cli/tests/projects.rs` checks the commands for each package manager with stand-ins. `scripts/cli-consumer.ts` adds and removes a feature in a monorepo with the real ones. Installing from the registry can only be checked after a release.
