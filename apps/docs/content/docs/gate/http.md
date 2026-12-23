# HTTP handler

[`createFeaturesHandler`](/docs/api/gate-server/handler/createFeaturesHandler) offers a [control plane](control-plane.md) over HTTP. [The JoinBud Gate server](self-hosting.md#the-joinbud-gate-server) answers the same routes below `/api`. This page shows how to mount it, lists its routes, and says what remains your responsibility. You need it for the [admin client and console](admin.md), and for engines in browsers or other services that load their configuration from your server.

The code on this page is the checked example [Control plane over HTTP](/docs/examples/gate-http).

## Mount it

The handler is a function from a web `Request` to a promise of a `Response`. Bun, Deno, edge runtimes and many server frameworks accept such a function directly. For Node's `http` module, convert the request and the response first.

::example gate-http#handler

| Option         | Purpose                                                                         |
| -------------- | ------------------------------------------------------------------------------- |
| `control`      | The control plane to offer                                                      |
| `authenticate` | Returns the caller as `{ id }`, or `null` for somebody unknown                  |
| `basePath`     | Path before `/projects`. The default is empty                                   |
| `maxBodyBytes` | Largest accepted body. The default is 1 MiB. Raise it if your drafts are larger |
| `onError`      | Receives failures that are answered with status 500. The answer has no detail   |

The promise never rejects. The scope comes from the URL and the caller from `authenticate`, never from a body.

## Authentication

The handler has no sign-in of its own. `authenticate` runs before anything else, and must verify a session, a token or a client certificate. What the caller may do is then decided by the `authorize` function of the control plane.

### Requests from other sites

A browser sends your cookies along with requests that another site's page starts, unless the cookie's `SameSite` setting prevents it. The handler adds one protection: every request except `GET` needs the content type `application/json`, which a page of another origin cannot send without permission from your server. `GET` requests change nothing.

If callers sign in with cookies, also **check the `Origin` header** in `authenticate`, as above, and do not allow foreign origins with credentials in your CORS settings. The handler sets no CORS headers. Callers that send a token in the `Authorization` header do not have this problem.

## Routes

All paths start with `<basePath>/projects/<project>/environments/<environment>/`, followed by `tenants/<tenant>/` for a tenant scope. Encode each part, for example with `encodeURIComponent`.

| Route                       | Permission  | Body or query                                                                | Answer                            |
| --------------------------- | ----------- | ---------------------------------------------------------------------------- | --------------------------------- |
| `GET manifest`              | `read`      |                                                                              | Definitions                       |
| `GET config`                | `read`      |                                                                              | Newest configuration              |
| `GET client-config`         | `client`    |                                                                              | Its part for clients              |
| `GET revisions`             | `read`      | `?before=<revision>`                                                         | Up to 100 revisions, newest first |
| `GET revisions/<revision>`  | `read`      |                                                                              | One revision                      |
| `GET audit`                 | `audit`     | `?after=<seq>`; without it, the newest                                       | Up to 100 entries, oldest first   |
| `GET audit/verification`    | `audit`     |                                                                              | Result of checking the log        |
| `GET propagation`           | `read`      | `?periodMs=<ms>`                                                             | Counts of client reports          |
| `GET drafts`                | `read`      |                                                                              | Open drafts                       |
| `POST drafts`               | `draft`     | `features`, optional `segments`, `base`, `title` and `description`           | The new draft                     |
| `GET drafts/<id>`           | `read`      |                                                                              | One draft                         |
| `PUT drafts/<id>`           | `draft`     | `digest`, `features`, optional `segments`, `base`, `title` and `description` | The changed draft                 |
| `POST drafts/<id>/validate` | `read`      | `{}`                                                                         | Problems and differences          |
| `POST drafts/<id>/simulate` | `simulate`  | `contexts`                                                                   | Decisions that would change       |
| `POST drafts/<id>/approve`  | `approve`   | `digest`, optional `note`                                                    | The approved draft                |
| `POST drafts/<id>/publish`  | `publish`   | `expectedRevision`, `reason`, optional `digest`                              | The new revision and `issues`     |
| `POST drafts/<id>/schedule` | `publish`   | `reason`, `atMs`, optional `digest`; without `atMs` it cancels               | The changed draft                 |
| `POST drafts/<id>/archive`  | `draft`     | `{}`                                                                         | The closed draft                  |
| `POST rollback`             | `rollback`  | `to`, `expectedRevision`, `reason`                                           | The new revision and `issues`     |
| `POST emergency`            | `emergency` | `feature`, `killed`, `reason`, optional `untilMs`                            | The new revision and `issues`     |
| `POST reports`              | `report`    | `client`, `state`, optional `revision`                                       | 204, empty                        |

`segments` in a draft replaces all [segments](targeting.md#segments) of the environment. Without it they stay as they are, and `{}` removes them. If others were published since the draft was written, an update without `segments` is refused with `conflict`.

Every request that is not a `GET` needs a JSON object as its body, even an empty one. `simulate` can need further permissions, see [Permissions and roles](control-plane.md). There is no route for `runDue`: call it in your server.

::example gate-http#call

### Lists on the JoinBud Gate server

[The JoinBud Gate server](self-hosting.md#the-joinbud-gate-server) stores the members of [lists](segments.md) apart from drafts. The handler of this package does not have these routes.

| Route                                                   | Permission | Body                             | Answer                                      |
| ------------------------------------------------------- | ---------- | -------------------------------- | ------------------------------------------- |
| `POST lists`                                            | `draft`    | `members`                        | `hash` and `count`, for a draft             |
| `GET drafts/<id>/members/<name>`                        | `read`     |                                  | Proposed `members`, and those it `replaces` |
| `GET segments/<name>/members`                           | `read`     |                                  | Members of now                              |
| `POST segments/<name>/members`                          | `sync`     | `replace`, or `add` and `remove` | `count`, `added` and `removed`              |
| `POST segments/<name>/amplitude`, `mixpanel`, `segment` | `sync`     | What that tool sends             | The tool's expected answer                  |

A list in a draft is a segment with `identity` and without `members`. To propose its members, upload them, and name the answer in the draft: `"members": { "beta-testers": { "hash": "…", "count": 2 } }`. A hash is only valid in the environment it was uploaded to. The answer has `replaces`, the hash of the list that these members replace. If that list changes before the publication, publishing answers with `conflict`, so that nobody who was removed comes back. You can send `replaces` yourself, with the hash of the list you worked with, and get the `conflict` at once if it is not the one of now. Revisions name members in the same way, and `config` contains them in full.

In a project whose environments share their segments, these belong to the environment `*`. It has drafts, revisions and an audit log, and no features.

### Seen users on the JoinBud Gate server

| Route                    | Permission   | Body                                | Answer                           |
| ------------------------ | ------------ | ----------------------------------- | -------------------------------- |
| `POST identities`        | `identify`   | `identities`, a list of up to 1,000 | `kept`, how many                 |
| `POST identities/search` | `identities` | Optional `find` and `skip`          | Up to 100, those seen last first |
| `POST identities/forget` | `identities` | `id`, or `all: true`                | `forgotten`, how many            |

Each of `identities` has an `id`, and can have a `tenantId` and `attributes`. See [Identities](identities.md#seen-users). Ids are never part of an address, because proxies log addresses.

### Experiments on the JoinBud Gate server

| Route                       | Permission | Body                                 | Answer                                             |
| --------------------------- | ---------- | ------------------------------------ | -------------------------------------------------- |
| `POST events`               | `report`   | `exposures`, `events` and a `batch`  | `counted`, how many belong to a running experiment |
| `GET experiments`           | `read`     |                                      | All, without results                               |
| `GET experiments/<name>`    | `read`     | `?source=server` counts only servers | One with its `results`, once it has started        |
| `PUT experiments/<name>`    | `draft`    | The plan                             | The experiment, and the `rule` that starts it      |
| `DELETE experiments/<name>` | `draft`    | `{}`                                 | Empty. A running one is refused with `conflict`    |

An exposure has `feature`, `ruleId` and `value`. An event has `name` and an optional `value`. Both name a person with `subjectId`, `anonymousId` or `tenantId`, and can say with `agoMs` how long ago it was, up to a day. One request has up to 1,000 exposures and 1,000 events.

Give each request a `batch`, an id of up to 64 characters. The server ignores a request whose `batch` it had within a day, so you can repeat one that failed.

A plan has `feature`, `hypothesis`, `identity`, `shareBps`, `days`, `variants` with a `value` and a `weightBps` each, the names of `metrics` with the main one first, and optionally a condition as `if`. The metrics of a project are at `/admin/projects/<project>/metrics`. See [Experiments](experiments.md).

### Health on the JoinBud Gate server

| Route                         | Permission  | Body                                                                             | Answer                                      |
| ----------------------------- | ----------- | -------------------------------------------------------------------------------- | ------------------------------------------- |
| `GET health`                  | `read`      |                                                                                  | `features` with their alerts, and `guarded` |
| `POST health`                 | `health`    | `feature`, `healthy` and optionally `reason` and `source`, or a list of `alerts` | `used`, how many                            |
| `PUT health/guards/<feature>` | `emergency` | `on`, whether to use the kill switch when it becomes unhealthy                   | `{}`                                        |

`alerts` is what Alertmanager and Grafana send. See [Integrations](integrations.md#alerts-of-your-monitoring).

### Pipelines and releases on the JoinBud Gate server

These belong to a project, below `/admin/projects/<project>`.

| Route                         | Who                                           | Body                              |
| ----------------------------- | --------------------------------------------- | --------------------------------- |
| `GET pipelines`               | Everybody in the project                      |                                   |
| `PUT pipelines/<name>`        | Who may change the definitions                | `identity` and `steps`            |
| `DELETE pipelines/<name>`     | Who may change the definitions                | `{}`                              |
| `GET releases`                | `read` in all environments of a release       |                                   |
| `POST releases`               | `draft` in all environments of the pipeline   | `pipeline`, `feature` and `value` |
| `POST releases/<id>/continue` | `publish` in the environment of the next step | `{}`                              |
| `POST releases/<id>/stop`     | Who started it, or `publish`                  | `reason`                          |

A step has an `environment`, `to`, which is `"everyone"`, `{ "shareBps": 1000 }` or `{ "segment": "beta-testers" }`, and optionally `hours` and `person`. A release has a `status` of `running`, `done` or `stopped`. While it runs, `stage` says what it waits for: `review`, `wait` or `person`. See [Release pipelines](releases.md).

### The calendar on the JoinBud Gate server

| Route                                    | Who                      | Answer                                                 |
| ---------------------------------------- | ------------------------ | ------------------------------------------------------ |
| `GET /admin/projects/<project>/calendar` | Everybody in the project | `entries` in the environments that you may read        |
| `POST /admin/repeats`                    | Everybody                | The next five times of the `zone` and `times` you send |

`calendar` needs `since` and `until` in milliseconds, up to 100 days apart. An entry has `kind`, `environment` and `atMs`. The kinds are `publish`, `start`, `end`, `repeat` and `restore`. `more` is `true` if there are over 2,000. See [Schedules](schedules.md).

### The warehouse on the JoinBud Gate server

Only administrators of the server use these. They are at `/admin/projects/<project>/environments/<environment>/warehouse`.

| Route          | Body                                                                          | Answer                                                |
| -------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------- |
| `GET`          |                                                                               | `warehouse` with its state, or `null`. Never a secret |
| `PUT`          | `kind`, `settings`, `ids` as `hashed` or `plain`, `secret`, optional `active` | `{}`                                                  |
| `DELETE`       | `{}`                                                                          | `{}`                                                  |
| `POST` `/test` | `{}`                                                                          | `{}`. A test row is sent within some seconds          |

Without `secret`, the old one stays, unless the address, the account or the user changes. The server then refuses with `secret-needed`. See [Warehouse](integrations.md#warehouse).

### The audit log of a project on the JoinBud Gate server

These need `audit` for the entries, in each environment and tenant by itself. They are below `/admin/projects/<project>`.

| Route               | Answer                                                                         |
| ------------------- | ------------------------------------------------------------------------------ |
| `GET audit`         | `entries`, the newest first, and `next`, or `null` at the end                  |
| `GET actors`        | Names by actor, from the newest entries that you may read                      |
| `GET actors/<name>` | The kind of an actor, and the roles in this project in places that you may see |

`audit` takes the filters `actor`, `action`, `feature`, `environment` and `tenant`. Repeat one to accept several values, as in `?action=publish&action=rollback`. An empty `tenant` is the project itself. `since` and `until` are times in milliseconds. Give `next` as `before` for older entries. An actor of an API key is `key:` with its identifier.

## Errors

A refusal is JSON of the form `{ "error": { "code": "...", "issues": [...] } }`. `issues` is present when a document has problems, and gives a `path` and a `code` for each.

::example gate-http#errors

| Status | Codes                                      | Meaning                                                                    |
| ------ | ------------------------------------------ | -------------------------------------------------------------------------- |
| 400    | `invalid-json`, `invalid-path`             | The body is not a JSON object, or repeats a field, or the URL is malformed |
| 401    | `unauthenticated`                          | `authenticate` returned `null`                                             |
| 403    | `denied`, `own-draft`                      | No permission, or an author tried to approve                               |
| 404    | `not-found`                                | No such route, method, project, revision or draft                          |
| 409    | `conflict`, `approval-required`, `limit`   | The state does not allow it, see [Control plane](control-plane.md)         |
| 409    | `unhealthy`, `killed`, `changed`, `closed` | A [release](releases.md#when-it-stops) cannot go on                        |
| 413    | `too-large`                                | The body exceeds `maxBodyBytes`                                            |
| 415    | `unsupported-media-type`                   | The content type is not `application/json`                                 |
| 422    | `invalid`                                  | An argument or a policy is not valid                                       |
| 500    | `internal`                                 | Something failed. `onError` has the cause                                  |

## Load configuration into an engine

`config` and `client-config` answer with an `ETag`. A client that sends it back as `If-None-Match` receives status 304 without a body while nothing has changed. [`httpProvider`](providers.md) does this for you:

::example gate-http#engine

Use `client-config` for browsers and apps. It contains only the policies of features marked `client-resolved`, and those are then public, including their rules. Servers you trust can load `config` with the `read` permission. Until something is published, both answer 404. `client-config` answers 500 when a `client-resolved` feature requires a feature that is not, or shares an exclusion group with one, because clients could then decide differently than the server. Publishing does not check this, so test it with your definitions.

All answers have `Cache-Control: private, no-cache`, because they depend on the caller. Do not let a shared cache store them.

## What the host must do

- **Authenticate** every request, and check the origin when you use cookies.
- **Authorize by scope.** The project, environment and tenant in the URL are whatever the caller wrote.
- **Limit rates.** The handler does not count requests. Verifying a long audit log and simulating many contexts take work, and a caller with `report` can invent client names.
- **Use TLS**, and set a time limit for requests in your server.
- **Watch** `onError` and the control plane's `onDenied`.
- **Call `runDue`** if you use schedules.
