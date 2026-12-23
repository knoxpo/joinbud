# ADR-42: Feature command line and admin console

- Status: Accepted (built and tested)
- Scope: `packages/gate/core/src/cli.ts`, `crates/joinbud-cli/src/gate.rs`, `packages/gate/admin`
- Source: JoinBud Gate PRD 14 and 15
- Ledger: [Gate ledger](../specification/gate-ledger.md)
- Related: [ADR-40](ADR-40-gate-control-plane.md)

## Decision

**There is one command line, `joinbud`.** The commands are `joinbud gate <command>`, one component next to `native`, `delta` and `compute`. An earlier command of its own was never released, so it has no alias.

**The commands stay in TypeScript, inside `@joinbud/gate`.** `joinbud` finds `dist/cli.js` in the project's own package and runs it. A manifest can be a TypeScript or JavaScript module, so a JavaScript runtime is needed anyway, and the comparison, simulation and explanation are the ones the package exports. A separate package could have another version than the application's rules. The two command files are not exported, no library file imports them, and only they may use Node.

**The command line works without a server.** It reads and writes one configuration file, for teams that keep configuration in files. It uses the validation, comparison and simulation of `@joinbud/gate`, and adds only file handling. It has no permissions: whoever can write the directory can publish.

**Publishing a file is compare-and-swap.** `publish` and `rollback` need the revision the caller expects, take a lock file and replace the target in one step. They refuse a file that was edited by hand or is older than its history. A lock left by a crash is never removed automatically, because the tool cannot know that its owner is gone.

**A kill switch is lifted only on purpose.** `publish` refuses to drop one, unless it is named with `--lift-kill-switch`. `rollback` keeps those in effect, and refuses when one belongs to a feature that is no longer defined.

**The admin package is a client first.** `createAdminClient` has one method for each route and needs no React. The console in `./ui` is a reference without styles. The control plane decides every permission. The console only leaves out buttons.

**The console never repeats or merges.** A conflict is shown, and a person decides. After a lost answer it says that the outcome is unknown.

**An emergency does not wait.** It starts while another request hangs, and does not need the drafts, the audit log or the propagation to have loaded. Several can run side by side. Each is sent once, and the page keeps every outcome.

## Consequences

- The console edits policies as JSON and has no form for schedules or for kill switches that end by themselves.
- Without the definitions and the revisions the console shows nothing, so operators need another way to call `emergency`.
- `joinbud gate` needs Node or Bun, and `@joinbud/gate` installed in the project. A project in Rust alone has to add it for these commands.
- `crates/joinbud-cli/src/components.rs` repeats the usage lines for help and suggestions. A test compares them with the TypeScript.
- Manifests written in TypeScript need a Node version that can load them. On Node 18 and 20 they do not load.

## Evidence

- `crates/joinbud-cli/tests/components.rs` checks dispatch, help and exit codes. `scripts/cli-consumer.ts` runs every command from a packed install in a project without other JoinBud packages.
- `packages/gate/core/src/cli.test.ts` starts the real command. It kills it before each change to a file, and runs ten publishers at once.
- `packages/gate/admin/src/index.test.ts` compares the client with the route table of the handler.
- `packages/gate/admin/fixture/run.ts` goes through a release in Chrome with four people, including lost answers and requests that never end.
