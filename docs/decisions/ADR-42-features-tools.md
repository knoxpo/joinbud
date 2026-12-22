# ADR-42: Feature command line and admin console

- Status: Accepted (built and tested)
- Scope: `packages/features-cli`, `packages/features-admin`
- Source: JoinBud Features PRD 14 and 15
- Ledger: [Features ledger](../specification/features-ledger.md)
- Related: [ADR-40](ADR-40-features-control-plane.md)

## Decision

**The command line works without a server.** It reads and writes one configuration file, for teams that keep configuration in files. It uses the validation, comparison and simulation of `@joinbud/features`, and adds only file handling. It has no permissions: whoever can write the directory can publish.

**Publishing a file is compare-and-swap.** `publish` and `rollback` need the revision the caller expects, take a lock file and replace the target in one step. They refuse a file that was edited by hand or is older than its history. A lock left by a crash is never removed automatically, because the tool cannot know that its owner is gone.

**A kill switch is lifted only on purpose.** `publish` refuses to drop one, unless it is named with `--lift-kill-switch`. `rollback` keeps those in effect, and refuses when one belongs to a feature that is no longer defined.

**The admin package is a client first.** `createAdminClient` has one method for each route and needs no React. The console in `./ui` is a reference without styles. The control plane decides every permission. The console only leaves out buttons.

**The console never repeats or merges.** A conflict is shown, and a person decides. After a lost answer it says that the outcome is unknown.

**An emergency does not wait.** It starts while another request hangs, and does not need the drafts, the audit log or the propagation to have loaded. Several can run side by side. Each is sent once, and the page keeps every outcome.

## Consequences

- The console edits policies as JSON and has no form for schedules or for kill switches that end by themselves.
- Without the definitions and the revisions the console shows nothing, so operators need another way to call `emergency`.
- Manifests written in TypeScript need a Node version that can load them. On Node 18 and 20 they do not load.

## Evidence

- `packages/features-cli/src/cli.test.ts` starts the real command. It kills it before each change to a file, and runs ten publishers at once.
- `packages/features-admin/src/index.test.ts` compares the client with the route table of the handler.
- `packages/features-admin/fixture/run.ts` goes through a release in Chrome with four people, including lost answers and requests that never end.
