# Control plane

The control plane decides how feature configuration changes: who may propose a change, who must review it, when it goes live, and how to undo it. This page explains its workflow and what you have to supply. It is optional. An engine accepts [configuration](configuration.md) from any source, and for a small project the [command line](cli.md) may be enough.

This page describes it as a library that runs inside your server, on your database and with your sign-in. If you prefer a program that is ready to start, with a web console, storage and sign-in, use [the JoinBud Gate server](self-hosting.md#the-joinbud-gate-server). It follows the same rules, so what this page says about drafts, approval, rollback, emergencies and the audit log applies to it too.

::pm add @joinbud/gate @joinbud/gate-server

The code on this page is the checked example [Review, publication and emergencies](/docs/examples/gate-control-plane).

::demo gate-control-plane Act as four people with different roles on a real control plane in memory. Publishing without an approval is refused with approval-required, and changing an approved draft removes the approval. A kill switch needs no review and survives a rollback. Every successful step adds an entry to the audit log.

## Set it up

[`createControlPlane`](/docs/api/gate-server/control/createControlPlane) needs three things: a store, a permission check, and the [definitions](definitions.md) of each project and environment.

::example gate-control-plane#setup

Every method except `runDue` takes the caller, a **scope** and its own arguments. A scope is a project and an environment, and optionally a tenant. Each scope has its own drafts, revisions and audit log. In a tenant scope the policies are those a [tenant](tenants.md) may set: a denial and, where the definition allows it, a value.

| Option      | Purpose                                                                               |
| ----------- | ------------------------------------------------------------------------------------- |
| `store`     | Where everything is kept. `memoryControlStore()` is for tests and local development   |
| `authorize` | Whether a caller has a permission in a scope. Only `true` allows                      |
| `manifest`  | Definitions of a scope, or `undefined` when the project or environment does not exist |
| `approvals` | Reviews a draft needs. The default is 1. With 0, authors can publish alone            |
| `onDenied`  | Called for each denied request, for monitoring                                        |
| `now`       | Clock. The default is `Date.now`                                                      |
| `newId`     | Creates draft identifiers. The default is `crypto.randomUUID`                         |

## Drafts

A draft holds the **complete** policies of the next revision, not a difference. Start from the `content` of the newest revision and change what you need, because a feature you leave out loses its policy.

::example gate-control-plane#draft

- `createDraft` refuses content that does not fit the definitions. The error lists each problem with its path.
- A draft cannot contain `killSwitch` or `killSwitchUntilMs`. Those belong to [emergencies](#emergencies).
- `validate` checks the draft again, because the definitions may have changed since, and compares it with the newest content. A comparison warns about rollouts whose change moves people who already have a value.
- `simulate` lists the decisions that would change for up to 100 contexts. It stores nothing. Published policies that no longer fit the definitions are left out of the comparison.
- `updateDraft` replaces the content. It needs the `digest` of the content you saw, so that you cannot overwrite what somebody else saved. It removes all approvals and the schedule.
- `archiveDraft` closes a draft. A scope can hold 100 open ones.

A draft remembers the content revision it started from as `base`. `createDraft` and `updateDraft` take that revision as an optional argument: pass the `contentRevision` your content was made from. If other content was published since, the call then fails with `conflict`. Without the argument, the draft counts as made from the newest content, even if you copied an older one.

After `base`, both take a `title` of up to 256 characters and a `description` of up to 4,096. They tell reviewers why, and change no decision. `updateDraft` keeps what you leave out, and removes what is empty.

## Approval and publication

::example gate-control-plane#publish

**An approval is for exact content.** The reviewer passes the digest of what they looked at. If the draft was edited in the meantime, the approval fails with `conflict`. Everybody who wrote part of a draft is an author, and no author can approve it. An approver can be the one who publishes. An approval stays valid when the reviewer loses the permission later. To withdraw it, save the draft again or archive it.

A draft that needs one approval and is scheduled after it. Until it is published or archived, its `status` is `open`, and `archiveDraft` can close it at any point:

```mermaid
stateDiagram-v2
  [*] --> Draft: createDraft
  Draft --> Approved: approve, by someone who is no author
  Approved --> Draft: updateDraft
  Approved --> Published: publish
  Approved --> Scheduled: schedule
  Scheduled --> Draft: updateDraft
  Scheduled --> Approved: cancelled, or a check fails
  Scheduled --> Published: runDue after its time, or publish
  Draft --> Archived: archiveDraft
  Published --> [*]
  Archived --> [*]
```

`publish` takes the newest revision you know, and as an optional last argument the digest of the content you looked at. It creates a revision with the next number, which engines accept because it is larger. It fails when:

| Code                | Cause                                                                                                                                                |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `conflict`          | Another revision is in effect than you expected, other content was published since the draft was written, the digest differs, or the draft is closed |
| `approval-required` | The draft lacks reviews                                                                                                                              |
| `invalid`           | The content no longer fits the definitions, or a kill switch cannot be kept                                                                          |
| `denied`            | The caller lacks the permission                                                                                                                      |

Failures are a [`ControlError`](/docs/api/gate-server/control/ControlError) with that `code` and, for policies, `issues`:

::example gate-control-plane#conflict

After a conflict over content, compare the draft with the newest revision, save it again with `updateDraft`, and have it reviewed again. Nothing is merged for you.

## Emergencies

`emergency` switches one feature off without a review. It needs a permission of its own and a reason.

::example gate-control-plane#emergency

A killed feature is unavailable to everyone in the scope, whatever its other policies say. In a tenant scope the feature is denied to that tenant, which needs `authority.tenant` in its definition.

- Kill switches are kept apart from the reviewed content. Publications and rollbacks carry them forward, and nothing but another emergency action, or the time in `untilMs`, lifts them. Tenant denials cannot have an end time.
- An emergency does not count as new content, so reviewed drafts and schedules stay valid.
- An emergency is published even when older content no longer fits the definitions. Always read `issues` in the result: engines with the current definitions may refuse that revision, and then the switch has no effect there. Publish content that fits the definitions to correct this.
- A switch takes effect when a client receives the new revision. A client that is offline does not learn of it. See [Security](security.md).

### When a killed feature leaves the definitions

A configuration may only name features that are defined. If you remove a feature from the definitions while its kill switch is in effect, the switch can no longer be part of a configuration, and older builds that still contain the feature would turn it on again. Therefore:

- `publish` and `rollback` fail with `invalid`, and the issue names the feature with the code `unknown-feature`.
- Somebody with the `emergency` permission has to restore the feature, once no old build needs the switch.
- Another emergency still goes through. Its revision lacks the old switch, which its `issues` report. Builds that still define the feature then stop treating it as killed.

So keep the definition of a killed feature until the builds that contain it are gone. A switch whose `untilMs` has passed blocks nothing.

## Schedules

`schedule` plans the publication of a draft. Nothing runs by itself: **your host calls `runDue`** for each scope, from a cron job or a timer. `runDue` publishes the drafts that are due.

::example gate-control-plane#schedule

Like `publish`, `schedule` takes the digest of the content you looked at as an optional last argument.

A schedule is not a permission. When the draft is due, the permission of whoever scheduled it, the approvals and the base are checked again. That check knows only the identifier of the person, so `authorize` must look roles up by `id`. A draft that fails loses its schedule, and the audit log records the attempt as `failed`. `runDue` returns only what it published, so look for such entries. Two cases are easy to miss:

- Of several drafts made from the same content, only the first is published. The others fail, because their base is no longer the newest.
- If `authorize` throws, for example because your database does not answer, nothing is published and the schedule stays. The next `runDue` tries again.

Failures of the store are thrown, so report them from your job.

`runDue` checks no caller and has no HTTP route. A draft is published at the first run after its time, not at the exact time. Pass `undefined` as the time to cancel.

## Rollback

`rollback` publishes the content of an earlier revision as a new one.

::example gate-control-plane#rollback

It needs no review, but a permission of its own. Kill switches stay as they are now: those in effect survive, and old ones do not return. A rollback fails if the old content no longer fits the definitions. It changes what later decisions say, and does not undo what users did with a feature.

## Permissions and roles

`authorize` receives the caller, one permission and the scope. It is asked before anything is read. An exception denies.

| Permission  | Allows                                                                    |
| ----------- | ------------------------------------------------------------------------- |
| `client`    | Read the configuration without the policies clients must not see          |
| `read`      | Read definitions, revisions, drafts and propagation, and validate a draft |
| `audit`     | Read and verify the audit log                                             |
| `draft`     | Create, edit and archive drafts                                           |
| `simulate`  | Evaluate a draft                                                          |
| `approve`   | Approve a draft written by others                                         |
| `publish`   | Publish a draft, plan it or cancel the plan                               |
| `rollback`  | Publish earlier content again                                             |
| `emergency` | Set and lift kill switches                                                |
| `report`    | Say which revision a client has                                           |

[`authorizeByRole`](/docs/api/gate-server/roles/authorizeByRole) turns roles into such a check. You supply a function that returns the roles somebody has in exactly the given scope:

| Role                 | Permissions                                                  |
| -------------------- | ------------------------------------------------------------ |
| `viewer`             | `client`, `read`                                             |
| `developer`          | `client`, `read`, `draft`, `simulate`, `report`              |
| `reviewer`           | `client`, `read`, `audit`, `simulate`, `approve`             |
| `release-operator`   | `client`, `read`, `audit`, `simulate`, `publish`, `rollback` |
| `emergency-operator` | `client`, `read`, `audit`, `emergency`                       |
| `tenant-admin`       | Everything except `report`, in tenant scopes only            |
| `organization-admin` | Everything                                                   |

Roles in a project do not reach its tenants unless your function says so. `simulate` in a tenant scope also needs `read` in the project, because decisions reveal its policy. In a project scope it needs `read` in each tenant that the contexts name.

## Audit log

Every successful change writes one entry, in the same commit as the change: who, when, the permission, the reason, the draft and its digest, the reviews, and the difference in policy. Denied requests are not in the log, because strangers could then fill it. Use `onDenied` for them.

::example gate-control-plane#audit

Each entry contains the hash of the one before and of the revision it published. `verifyAudit` recomputes all of them. It finds:

- changed, missing, reordered and inserted entries,
- revisions that were changed or have no entry,
- publications whose content or approvals differ from what was reviewed, or that an author approved,
- rollbacks and kill switches that differ from what the log says.

It **cannot** find:

- that the newest entries were removed, together with the revisions they published,
- entries that somebody with write access to the database rewrote with new hashes.

To detect both, keep the returned `length` and `hash` somewhere the database administrators cannot write. Later, compare the hash with that of the entry at the same position. The log does not prove who used an account, and it does not record who read something.

## Propagation

A publication is not in effect everywhere at once. Clients can report the revision they have, for example from the status of a [connection](providers.md), and `propagation` counts them:

::example gate-control-plane#propagation

It counts the reports of the last five minutes unless you pass another period, and gives the publication time, so you can see how far a kill switch has spread. A client that reports nothing is not counted. Reports come from the clients themselves and prove nothing.

## Write a storage adapter

The library includes only a memory store, and it loses everything when the process ends, including the audit log. For production, implement [`ControlStore`](/docs/api/gate-server/control/ControlStore) on your database. [Self-hosting](self-hosting.md#store-it-in-your-database) shows a complete one for SQLite. It has nine methods, and one of them matters most: `commit`.

- `commit` stores the audit entry, the revision and the draft **all or nothing**, in one transaction.
- It returns `false`, and stores nothing, unless `audit.seq` is exactly one more than the last of that scope. A unique key on scope and `seq` enforces this between processes.
- Compare all fields of a scope. Do not join them to one string without escaping, or two scopes can become one.
- Return what was stored. The order of object fields does not matter, but every value must be the same.
- `report` keeps the newest report of each client and may forget old ones.

Run [`checkControlStore`](/docs/api/gate-server/testing/checkControlStore) in the adapter's tests, against a real database:

::example gate-control-plane#adapter

It throws with a message that says what is wrong. It tests concurrent commits, pages, and the separation of scopes. It cannot test a crash in the middle of a commit, so rely on a transaction for that.

Several processes can share a store. When two act on the same state, one commit fails, and that process reads the state and decides again.

## Limits

- Revisions, drafts and audit entries are never deleted by the control plane.
- Configurations it publishes have no `expiresAtMs`, so clients keep the last one for as long as they are offline.
- A reason or note has at most 2,000 characters, and an identifier 256.
- It sends no notifications and pushes nothing to clients.

## Next

- [Self-hosting](self-hosting.md): run it on your own server and database, with backups and upgrades.
- [HTTP handler](http.md): offer these methods to clients and tools.
- [Admin client and console](admin.md): use them from scripts and a page.
- [Lifecycle](lifecycle.md): retire features that are no longer needed.
