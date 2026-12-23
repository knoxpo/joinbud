# Self-hosting

JoinBud Gate has no hosted service, so every way of using it is self-hosting. This guide goes from a file in your repository to a control plane with reviews in your own server, and says what you have to operate at each step. The code is the checked example [Self-hosting on SQLite](/docs/examples/gate-self-hosting), which runs with a real server and a real database file.

```steps Three steps, and you can stay on any of them
# A file in the repository | A change is a commit and a deployment. Nothing to operate
# Your own endpoint | Running applications fetch the file. A change needs no new build
# An embedded control plane | Reviews, rollback and an audit log, with your sign-in and your database
```

| You need                                              | Step          |
| ----------------------------------------------------- | ------------- |
| Percentage rollouts and rules, changed by developers  | File          |
| To switch something off without a deployment          | Endpoint      |
| Reviews, permissions, an audit log or planned changes | Control plane |

Start with the first step that is enough. The definitions and the code that reads features stay the same in all three.

::example gate-self-hosting#definitions

## Step 1: a file

::example gate-self-hosting#file

The file is reviewed and versioned like the rest of your code. Check it in continuous integration with [`joinbud-gate validate`](cli.md#validate). A server that reads the file at its start needs a restart to see a change.

## Step 2: your own endpoint

::pm add @joinbud/gate @joinbud/gate-server

Serve the file, or a row of your database, from your server. The complete document contains all rules, so send browsers only the [public part](server.md#client-configuration):

::example gate-self-hosting#endpoint

The [HTTP provider](providers.md) follows it in browsers and in other servers. It asks again after `pollMs`, and an unchanged document is answered with status 304:

::example gate-self-hosting#client

- **Raise `revision` with every change.** A client that already has a revision ignores another document with the same number. [`joinbud-gate publish`](cli.md#publish) does this for you and keeps the earlier revisions.
- **Give the request a timeout,** as above. Nothing is retried while a load is under way.
- **Servers may load the complete document,** but not from a public address.

## Step 3: a control plane

The [control plane](control-plane.md) is a library in your server. It is not a service that you install, and there is no container image.

```layers Who supplies what
# Clients | Browsers, apps and other servers
- [HTTP provider](providers.md): Included. Polls, retries and keeps the last good configuration
# * Your server | A process that you already run
- [HTTP handler](http.md): Included. You mount it at a path
- [Control plane](control-plane.md): Included. Drafts, reviews, publication, audit log
- [Console](admin.md): Included, as a React component for a page of yours
- Sign-in and roles: Yours. Two functions connect them
- Scheduled jobs: Yours. A timer calls one method
# Your database | One that you already back up
- Storage adapter: Yours. Nine methods, and a check that tests them
- Data: Revisions, drafts, audit log and client reports
```

### Store it in your database

Only a memory store is included. This adapter for SQLite, through Bun's built-in driver, is part of the example and not a package. Copy it, or write the same for your database:

::example gate-self-hosting#store

It keeps each record as JSON next to the columns it searches by. The parts to carry over to another database are the primary keys, and one transaction for `commit` that lets no other process write between reading the last `seq` and adding the next. In PostgreSQL or MySQL the primary key on scope and `seq` guards this too: catch the error for a duplicate key, roll back and return `false`.

Test the adapter against the real database, not a replacement for it:

::example gate-self-hosting#check-store

### Connect sign-in and roles

`authorize` says who may do what, and the example reads it from a table:

::example gate-self-hosting#control

`authenticate` says who is calling. Here it looks up a session cookie, and refuses changes that come from another site:

::example gate-self-hosting#sign-in

### Move from the file

Publish the content of the file as the first revision, then deploy the version of your application that reads from the control plane:

::example gate-self-hosting#move

A control plane starts at revision 1. An engine that already has a larger revision ignores it, so do not pass the old file to the engine as well, and use a new address and a new cache key. Keep the old address until no client asks for it.

## Several server processes

Each process has its own engine, and all of them follow the database. They need no connection to each other:

::example gate-self-hosting#process

- **Processes can disagree for a moment,** up to the poll interval. A [pinned scope](server.md) keeps one request on one revision. If a page is rendered by one process and its data by another, let the server [send its decisions](server.md) to the page instead of deciding twice.
- **The same person gets the same rollout everywhere,** because it is computed and not stored.
- **Two people who publish at the same time** cannot overwrite each other. One of them gets `conflict`.
- **SQLite serves the processes of one machine.** For several machines use a database with a server, such as PostgreSQL.

Planned publications need a timer. It may run in every process, because a draft is published only once:

::example gate-self-hosting#jobs

## Caching

| Place                    | What to do                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Server process           | The engine is the cache. Reading a feature asks neither the database nor the network                                           |
| Browser or app           | Pass a [`cache`](providers.md#keep-the-last-good-configuration) to start with the last good configuration                      |
| CDN in front of step 2   | Allowed for the public part only. Its `max-age` adds to the delay of a kill switch                                             |
| CDN in front of step 3   | Do not let it store answers. The handler sends `private, no-cache`, because answers depend on the caller                       |
| Start without a database | A process without a configuration uses the defaults of the definitions. Refuse to start, as above, or keep a `cache` in a file |

## How long a kill switch takes

::example gate-self-hosting#kill

A switch works in a process once that process has the revision. Without failures that takes at most:

- the poll interval plus 10 percent, because polls are spread out,
- plus the `max-age` of a cache in between,
- plus the time of the request.

With `pollMs: 60_000` and a `max-age` of 15 seconds, count on about 80 seconds. After failed loads, the next attempt can be up to `maxRetryMs` away, which is 60 seconds by default. A client that is offline does not learn of the switch at all.

To be faster, poll more often, or [push updates](providers.md#push-updates) with what your database or message system offers. The process that handled the emergency can call `refresh()` at once, as above. [Propagation](control-plane.md#propagation) shows how many clients have the new revision, if they report it. Whatever the interval, the server has to refuse an operation that must stop.

::demo gate-connection Cut the client off, publish a kill switch and move the clock. The switch arrives only with the next successful load.

## Back up and restore

Back up the revisions, the drafts and the audit log together, in one consistent copy. Client reports can be lost. In step 1 and 2, the repository or the directory with the file and its history is the backup.

::example gate-self-hosting#backup

The hash proves later that the end of the log was not cut off, which the log cannot show by itself.

**A restored database can be older than its clients.** They refuse smaller revisions, and take an equal number for the revision they already have, even if its content differs. So after a restore:

1. Compare `verifyAudit` with the hash you kept.
2. Look for kill switches that were set or lifted after the backup, and repeat them. The backup does not contain them.
3. Publish until the revision is larger than any that a client has. The largest is in your logs, or in the engines that still run.

::example gate-self-hosting#restore

Try this once before you need it.

## Upgrades

**Your own definitions.** A process refuses a configuration that names a feature it does not know, and keeps its old one. During a deployment, old and new processes run side by side. Therefore:

- To add a feature, deploy the definitions everywhere first, and publish policies for it afterwards.
- To remove one, publish a configuration without it first, wait until all clients have it, and then remove the definition.
- Apps that are not updated for months keep old definitions. Give them an address of their own if you publish policies for new features, or let the server [send decisions](server.md).

**The packages.** All JoinBud packages have the same version number, so update them together. Below version 1.0, a minor version can contain breaking changes. The [changelog](https://github.com/knoxpo/joinbud/blob/main/CHANGELOG.md) lists them. Back up the database and run `checkControlStore` with the new version before you deploy.

**The database.** The tables are yours, and no package changes them. `checkControlStore` tells you if a new version stores something your adapter loses.

## What you are responsible for

| Task           | What it means                                                                                                               |
| -------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Availability   | If your endpoint is down, clients keep the last good configuration. New clients without a cache have the defaults           |
| Sign-in        | Verify every session, and check the origin of requests with cookies                                                         |
| Permissions    | Decide who may publish, and give `emergency` and `rollback` to few people                                                   |
| Limits         | Limit the rate of requests and set timeouts. The handler does neither                                                       |
| Encryption     | Use TLS. Encrypt the database and its backups if rules name people                                                          |
| Backups        | Make them, and test a restore                                                                                               |
| Monitoring     | Watch `onError`, `onDenied`, failed jobs, the status of [connections](providers.md#follow-the-status) and refused documents |
| Audit evidence | Keep the last hash outside of the database                                                                                  |
| Storage growth | Nothing is ever deleted. Every revision contains the complete configuration                                                 |
| Personal data  | Rules, audit entries and reports can contain [identifiers](security.md#personal-data)                                       |

If this is more than you want to operate, a hosted product may fit better. The [comparison](compared.md#what-self-hosting-takes) also shows what the other products need on your own servers.

## Next

- [Control plane](control-plane.md): drafts, approval, rollback and emergencies in detail.
- [HTTP handler](http.md): all routes and errors.
- [Security](security.md): what to check before you go live.
