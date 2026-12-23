# Security

This page says what feature flags protect, what they do not, and which parts are the task of your application. Read it before you use a feature to hide something, and before you put a [control plane](control-plane.md) on a network.

## A flag is not access control

**A feature decision in a browser or an app is a hint for the interface. The server must authorize every operation**, whatever the client's flags say.

- Whoever uses a client can change its code, its context and its stored preferences, and can send requests without it.
- A [rollout](targeting.md) spreads people evenly. Its hash is not cryptographic and its inputs are not secret, so it does not keep anybody out.
- An `entitlement` condition tests facts that your host supplies. It does not check a payment. Look the entitlement up on the server when the operation runs.
- Code of a disabled feature may still be in the bundle. [Leave it out of the build](build.md) if it must not be there.

On a server you can use a decision as one condition of an operation, for example to stop new orders with a kill switch. Check the user's permission as well.

## What reaches the browser

`visibility` in the [definition](definitions.md) decides what the server functions hand out:

| Visibility              | `clientConfig` and `GET client-config` | `projectFeatures` |
| ----------------------- | -------------------------------------- | ----------------- |
| `client-resolved`       | Full policy, including rules           | Value and status  |
| `server-resolved`       | Nothing                                | Value and status  |
| `server-only` or absent | Nothing                                | Nothing           |

- The policy of a `client-resolved` feature is public. Do not write customer names, user identifiers or plans that nobody should know into its rules.
- **Definitions in client code are public too**, with every key, description, owner and link, whatever the visibility.
- `config`, `explain`, `simulate` and exposure reasons reveal policy. Give them to staff only.
- A projection belongs to one user. Do not cache a page that contains one for others. Its `audience` finds mix-ups and is not a signature. Put it into HTML with `serializeForHtml`. See [Server](server.md).

## Untrusted configuration

Configuration, projections and contexts are checked as untrusted input. An invalid document has no effect, and the last accepted one stays in force. A document is refused when it:

- has an unknown field or version, so that an old client does not silently skip a restriction,
- names another project, environment, manifest or tenant than the engine expects,
- has a revision that is not larger than the accepted one, so an old document cannot be replayed to a running engine,
- contains a field named `__proto__`, `constructor` or `prototype`, or an accessor, a symbol or a function,
- repeats a field, if it is given as text to `parseConfig` or another parser. `JSON.parse` hides repeated fields, so parse text with [`parseJson`](/docs/api/gate/schema/parseJson),
- exceeds a limit.

| Limit                                 | Value             |
| ------------------------------------- | ----------------- |
| Features                              | 10,000            |
| Rules for one feature                 | 100               |
| Conditions in one tree, and its depth | 256, 8            |
| Entries in a list                     | 1,000             |
| Length of one string                  | 4,096 bytes       |
| Document given as text                | 16 MiB            |
| Body of an HTTP request               | 1 MiB, adjustable |

These limits bound the work of one document. They do not replace a limit on requests.

**Configuration is not signed.** Whoever controls the server, the file or the connection it comes from can switch features on. Use TLS and restrict who can write. After a restart an engine accepts any valid revision, including an old one from a cache.

A TypeScript or JavaScript manifest is code. The [command line](cli.md) runs it when it loads it.

## Kill switches and offline clients

A kill switch denies a feature regardless of everything else, once the client **has** the revision that contains it. Until then the client keeps its last configuration.

- An offline client does not learn of a kill switch. Neither does one whose requests are blocked.
- A scope created with `pinned: true` keeps the configuration it started with. Use one per request, not for a long job.
- How soon others learn of it depends on your polling or push channel. [Propagation](control-plane.md) reports come from clients and prove nothing.
- `expiresAtMs` in a configuration limits how long clients trust it: afterwards a feature is unavailable, unless its definition says `onExpired: 'last-known-good'`. The control plane does not set an expiry, so this is available only if you publish configuration in another way.
- The engine reads no clock. A window, an expiry and the end of a kill switch take effect when the host passes a new time with `refreshTime` or a new context.
- A kill switch with an end time lifts itself, even if the problem remains.

To stop something dangerous for certain, refuse it on the server.

## Tenants

- Take `tenantId` from the authenticated session, never from a parameter the user can edit.
- Pass the tenant you expect to `features.apply(config, tenantId)`. A document cannot say by itself whose it is.
- A tenant has no say unless the definition gives it `authority.tenant`: with `'restrict'` it can deny the feature, with `'assign'` it can also set a value. A project kill switch still wins.
- `removeTenant` forgets a tenant's denials too. Load its configuration again before you evaluate for it.
- In the control plane each tenant is a scope of its own, and `authorize` must check it. A role in one scope gives nothing in another unless your code says so.

See [Tenants](tenants.md).

## Control plane

- The host authenticates and authorizes. A mistake in `authenticate` or `authorize` opens everything behind it. Only `true` allows, and an exception denies.
- With sign-in by cookie, check the `Origin` header. See [HTTP handler](http.md).
- **Limit rates in the host.** Neither the handler nor the control plane counts requests.
- `simulate` reveals policy through its results. In a tenant scope it needs `read` in the project as well, so tenant administrators cannot explore the project's rules with it.
- One person with two accounts can review their own draft. The control plane knows only identifiers.
- With `approvals: 0` nobody reviews anything.
- A [feature that is switched off by itself](integrations.md#switch-off-by-itself) lets everybody with a key of the role `monitor` switch it off. Keep that key as secret as one for emergencies.
- `emergency` and `rollback` need no review. Give those permissions to few people, and watch the log.

### What the audit log cannot show

`verifyAudit` finds entries and revisions that were changed, removed from the middle or inserted. It does not find that the newest ones were removed, nor a log that somebody with write access to the database rewrote with new hashes. Keep the last hash somewhere else to detect both. Denied requests are reported to `onDenied`, and reading is not recorded at all.

## Personal data

- The engine evaluates contexts in memory. It has no telemetry, sends nothing and stores nothing.
- Use opaque identifiers for `subjectId` and `anonymousId`. Put into `attributes` only what your rules need.
- `explain` names the context fields that were present, not their values. Its result can still allow conclusions about a person.
- Rules that list people store those people in the configuration, in every revision, and in the audit log. The control plane deletes none of them. Prefer an attribute such as a group, which your host sets.
- [Lists on the JoinBud Gate server](segments.md#what-is-stored) are kept outside of drafts and the audit log, and are deleted about a day after nothing uses them any more. Every server that loads the configuration has them.
- [An override](identities.md#give-somebody-a-value) is a rule that lists people, with the same consequences.
- The JoinBud Gate server can [keep the users it sees](identities.md#seen-users). That is off until an administrator switches it on for an environment. It deletes them after the days you choose.
- [Experiments](experiments.md#what-is-stored) store a hash of an id for each person, with what they saw and totals of what they did. It is deleted 30 days after the end. A hash of an id is still personal data.
- [Webhooks](integrations.md#webhooks) send the names of staff and their reasons to the addresses that an administrator entered. They contain nothing about your users, unless somebody wrote it into a reason or a title.
- A [warehouse](integrations.md#warehouse) gets a row for each exposure and event, with ids of users that are hashed unless an administrator chose otherwise. Ids of tenants are not hashed. The server deletes a row once it is copied. Your warehouse keeps it until you delete it.
- The database of the server has the credentials of a warehouse and the addresses of webhooks in readable form. The console never shows them again. Protect the file and its backups, and use a warehouse user that can only insert into this table.
- Audit entries contain the identifiers of staff, their reasons and notes. Use opaque identifiers there too, and leave personal data out of the text.
- Contexts sent to `simulate` reach your server. The control plane does not store them, but your request logs might.
- A test that somebody [saves in the console](console.md#test-before-you-publish) stores the described person on that server, with every value. Use invented people.
- The `client` in a report should name an installation, not a person.

### Exposure events

`trackExposure` tells your function which features were used. It sends nothing. An event has the key, value, reason, rule and revision, and no identity. Once you add an identity and send it, it is personal data: ask for consent where the law requires it. The reason and the rule reveal policy, so send them only to systems that may know it. See [Orchestration](orchestration.md). `createMeasure` adds the ids you give it and sends them to your server. It has a [switch for consent](experiments.md#send-what-happens).

## Checklist

- [ ] The server authorizes every operation without relying on client flags.
- [ ] Only features that may be public are `client-resolved`, and their rules name nobody.
- [ ] Client definitions contain no internal descriptions or links.
- [ ] Tenant and user come from the session.
- [ ] An embedded control plane has an adapter for a database, and `checkControlStore` passes.
- [ ] The JoinBud Gate server is behind a proxy with TLS, and `--public-url` is its `https` address.
- [ ] `authorize` checks the scope for every permission, including `client` and `report`.
- [ ] The host limits requests, and checks the origin for cookie sign-in.
- [ ] The last audit hash is kept outside of the database.
- [ ] Somebody has tried a kill switch and knows how long it takes to spread.
