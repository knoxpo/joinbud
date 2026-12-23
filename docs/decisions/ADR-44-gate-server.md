# ADR-44: Self-hosted feature server

- Status: Accepted (built and tested)
- Scope: `crates/joinbud-gate-server`, `crates/joinbud-gate/src/analysis.rs`, `apps/gate-console`, `spec/gate/v1/control`
- Source: a request for a server with storage and a web interface that a team runs itself
- Ledger: [Gate ledger](../specification/gate-ledger.md)
- Related: [ADR-40](ADR-40-gate-control-plane.md), [ADR-42](ADR-42-gate-tools.md), [ADR-43](ADR-43-gate-rust-evaluator.md)

## Decision

**One program contains everything.** `joinbud gate serve` starts the control plane, storage, sign-in, planned publications and the console. It needs no Node, no database server and no files next to it. It is in Rust because the `joinbud` executable is, and because the evaluator for simulation existed.

**The rules exist twice, and one set of recordings holds them together.** The TypeScript library stays, for teams that embed the control plane. `packages/gate/server/fixture/record.ts` plays scenarios against it and writes the answers, the revisions and the hashes to `spec/gate/v1/control`. Both implementations replay them. A rule changes in both, or a test fails.

**The HTTP interface is that of `@joinbud/gate-server`.** Existing clients, providers and `@joinbud/gate-admin` work unchanged. The server's own routes, for people, keys and projects, are outside of `/projects`.

**Storage is SQLite only.** A transaction covers the check of a permission, the change and the audit entry. Each request takes the one connection. PostgreSQL would allow several machines, and is left until somebody needs it.

**Definitions live in the server and in the application.** The server needs them to check rules and to draw forms. The console can create them or import them from code. An application refuses features it does not know, so the console says that the application has to be deployed first.

**Accounts are local, and no password is ever chosen for somebody.** The first administrator, new people and forgotten passwords use a link that works once. The code is in the fragment of the address, so it reaches no request log. Passwords are stored with Argon2id. Sessions and keys are random, and only their hashes are stored.

**Administrators manage people, not rules.** Roles deny by default and are read again for every request. A key belongs to one environment, and cannot write or approve, because a person with a key could otherwise act as two.

**Limits on sign-in count addresses, not accounts.** A lock on an account would let strangers lock out the administrators. The number of counters is bounded. When it is reached, the oldest one that is below its limit makes room.

**The safe setup is the default.** The server listens on this machine only. Other addresses need `--public-url`, and changes with a cookie must come from that origin. A proxy is trusted only with `--trust-proxy`.

**An experiment is a rule, and the server only counts.** Its rule is reviewed content, so the state of an experiment follows the publications: it runs while its rule is published. The server refuses another split meanwhile. It keeps the first value and totals of each person instead of events, because SQLite is no event store, and because less about people is stored. The price is that a metric must be chosen before the start. Ids are hashed with a secret of each experiment. The result compares means with a normal approximation, which needs no library, and shows nothing below 50 people in a group.

**Segments are part of the configuration, and applications still decide alone.** A segment with rules is reviewed content like a feature. The members of a list are data: they are stored by hash next to the environment they belong to, change without a review unless a setting asks for one, and appear in the audit log as numbers. A configuration says `schemaVersion: 2` only when it has segments, so nothing changes for others. Clients never receive a list, because everybody can read their configuration.

**Shared segments are a stream of their own, the environment `*`.** So reviews, history and the audit log needed no second implementation. A publication there gives every environment a new revision in one transaction, or none. The strictest environment decides how many approvals it needs. A project chooses this before its first segment, because it would later be unclear whose segments and whose reviews remain.

**Other systems send members, and the server fetches nothing.** Their key can change members and do nothing else. Changes wait a few seconds and are applied together, under the permission that the key has at that moment.

**Others are told from a table.** A webhook message is written in the transaction of the change, and sent afterwards until it arrives or is given up. So nothing is told that did not happen, and a crash loses nothing. Signatures follow Standard Webhooks, which has libraries. Sending needs HTTPS, and `ureq` with rustls does it without an async runtime. Only administrators of the server choose an address, because it can be inside of the network.

**Monitoring is asked for its opinion, and not for its numbers.** The server stores that a feature is unhealthy, and not why it thinks so. Teams have alerts already, and a second place with thresholds would disagree with them. Using the kill switch by itself is a choice for each feature, and lifting it is left to a person.

**A release is an author, not a power.** Each step is a change request with the rights of whoever started the release, checked again at that moment. It publishes only content that it wrote itself, which its digest proves. It stops at everything unexpected, and never rolls back.

**The console is an ordinary JoinBud application.** It uses `router`, `di`, `forms`, `resource` and `gate-admin`, and is embedded at build time. Its look comes from `packages/ui`, a private package with shadcn/ui components on Base UI that other internal interfaces can use. The content security policy of the server stays strict. A release build fails without it. The reader approves content, not a description: the console builds the differences from the draft whose digest it sends, and can show the exact rules.

## Consequences

- A change of a rule needs the same work in two languages, and new recordings.
- The server is one process on one machine. Requests wait for each other at the database.
- There is no single sign-on, no second factor, no mail and no container image.
- Attackers with many addresses are slowed down, not stopped.
- The journal of administrative actions can only grow, but has no hashes.
- `joinbud` grew by an HTTP server and SQLite. Building it needs a C compiler.
- The console has a definition form with JSON for values that have no simpler input.

## Evidence

- `crates/joinbud-gate-server/tests/conformance.rs` and `packages/gate/server/src/conformance.test.ts` replay the same recordings, including random sequences of actions.
- `crates/joinbud-gate-server/tests/server.rs` covers sign-in and its limits, origins, sessions, links, keys, roles, input limits, planned publications and simultaneous writers.
- `apps/gate-console/browser.ts` starts the real server in Chrome. Two people go from the setup link to a reviewed rollout, a kill switch, a rollback and a planned publication, at 1280 px in light and at 375 px in dark. A sample application follows with an API key.
- `crates/joinbud-cli/tests/components.rs` starts the server and copies its database through `joinbud gate`.
