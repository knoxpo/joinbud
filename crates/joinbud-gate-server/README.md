# joinbud-gate-server

Self-hosted JoinBud Gate in one program: the control plane on SQLite, sign-in, API keys and a web
console. The guide is `apps/docs/content/docs/gate/self-hosting.md`, and
[ADR-44](../../docs/decisions/ADR-44-gate-server.md) explains the choices.

```sh
cargo run -p joinbud-gate-server -- serve
```

The console is `apps/gate-console`, and its components are in `packages/ui`. Build it first with `bun run build:gate-console`.
Without it, the program shows a page that says so. Set `JOINBUD_GATE_CONSOLE=required` to make
such a build fail.

| File                                                     | Content                                                               |
| -------------------------------------------------------- | --------------------------------------------------------------------- |
| `store.rs`                                               | Tables and queries                                                    |
| `control.rs`                                             | Rules for drafts, reviews, revisions, kill switches and the audit log |
| `handler.rs`                                             | The HTTP interface of `@joinbud/gate-server`                          |
| `roles.rs`                                               | Permissions                                                           |
| `accounts.rs`                                            | People, sessions, links, keys and projects                            |
| `segments.rs`, `identities.rs`, `measure.rs`, `stats.rs` | Lists, seen users and experiments                                     |
| `hooks.rs`, `health.rs`, `pipelines.rs`                  | Webhooks, alerts and releases                                         |
| `http.rs`                                                | Network, cookies, limits and headers                                  |

`control.rs` and `handler.rs` follow the TypeScript package `packages/gate/server`. Both replay
`spec/gate/v1/control`, which `packages/gate/server/fixture/record.ts` writes. Change a rule in
both, then record again.
