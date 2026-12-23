# Self-hosting

JoinBud Gate has no hosted service, so every way of using it is self-hosting. This guide goes from a file in your repository to a server with a web console for your team, and says what you have to operate at each step. If you want the console, go straight to [the JoinBud Gate server](#the-joinbud-gate-server). The code of the other steps is the checked example [Self-hosting on SQLite](/docs/examples/gate-self-hosting), which runs with a real server and a real database file.

```steps Three steps, and you can stay on any of them
# A file in the repository | A change is a commit and a deployment. Nothing to operate
# Your own endpoint | Running applications fetch the file. A change needs no new build
# A control plane | Reviews, rollback, kill switches and an audit log. Start the ready server, or embed the library in yours
```

| You need                                              | Step          |
| ----------------------------------------------------- | ------------- |
| Percentage rollouts and rules, changed by developers  | File          |
| To switch something off without a deployment          | Endpoint      |
| Reviews, permissions, an audit log or planned changes | Control plane |
| A web interface to manage features                    | Control plane |

Start with the first step that is enough. The definitions and the code that reads features stay the same in all three.

::example gate-self-hosting#definitions

## Step 1: a file

::example gate-self-hosting#file

The file is reviewed and versioned like the rest of your code. Check it in continuous integration with [`joinbud gate validate`](cli.md#validate). A server that reads the file at its start needs a restart to see a change.

## Step 2: your own endpoint

::pm add @joinbud/gate @joinbud/gate-server

Serve the file, or a row of your database, from your server. The complete document contains all rules, so send browsers only the [public part](server.md#client-configuration):

::example gate-self-hosting#endpoint

The [HTTP provider](providers.md) follows it in browsers and in other servers. It asks again after `pollMs`, and an unchanged document is answered with status 304:

::example gate-self-hosting#client

- **Raise `revision` with every change.** A client that already has a revision ignores another document with the same number. [`joinbud gate publish`](cli.md#publish) does this for you and keeps the earlier revisions.
- **Give the request a timeout,** as above. Nothing is retried while a load is under way.
- **Servers may load the complete document,** but not from a public address.

## Step 3: a control plane

A [control plane](control-plane.md) adds drafts, reviews, planned changes, rollback, kill switches and an audit log. There are two ways to have one, and both offer the same [HTTP interface](http.md). Clients cannot tell them apart.

|              | [The JoinBud Gate server](#the-joinbud-gate-server) | [Embedded in your server](#embed-the-control-plane) |
| ------------ | --------------------------------------------------- | --------------------------------------------------- |
| What it is   | One program that you start                          | A library that you call                             |
| Web console  | Complete, without JSON                              | A plain [React component](admin.md)                 |
| Database     | SQLite, included                                    | Yours. You write the adapter                        |
| Sign-in      | Accounts of its own                                 | Yours                                               |
| You write    | Nothing on the server                               | An adapter, two functions and a timer               |
| Choose it if | You want an interface for the team                  | Everything must live in your database and sign-in   |

## The JoinBud Gate server

The server is part of the [JoinBud CLI](../cli/index.md). It needs no Node, no database server and no JoinBud application.

::pm add -g @joinbud/cli

```sh
joinbud gate serve
```

It creates the file `gate.db` in the current directory and listens on `http://localhost:4680`, for this machine only. The first start prints a link. Open it and choose a name and a password for the first administrator. There is no default password.

```steps From an empty server to a rollout
# Create a project | It gets two environments. `development` needs no review, `production` needs one
# Define a feature | In the console, or import what `joinbud gate generate` prints from your code
# Connect the application | Create an API key and give it to the provider
# Change the rules | Every change is a change request first. It shows the difference in words
# Review and publish | Somebody else approves it for production. Then it goes live
# Switch it off | The kill switch needs no review, and stays until somebody lifts it
```

### Connect an application

Create a key under **API keys**. The console then shows the address to use. A key belongs to one environment of one project. Use the role `app-client` in browsers and apps, where everybody can read the key. It gives access to the [public part](server.md#client-configuration) only. `app-server` can read everything, so keep such a key secret.

```ts
import { configured, createFeatures } from '@joinbud/gate';
import { connect, httpProvider } from '@joinbud/gate/providers';
import { definitions } from './features';

const engine = createFeatures({
  definitions,
  project: configured('shop'),
  environment: 'production',
});
connect(
  engine,
  httpProvider({
    url: 'https://gate.example.com/api/projects/shop/environments/production/client-config',
    fetch: (url, init) =>
      fetch(url, {
        headers: { ...init.headers, authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(5_000),
      }),
  }),
);
```

**Your application still contains the definitions.** The server has its own copy, so that it can check rules and show forms. An application refuses a configuration with a feature it does not know, and keeps the one it has. So deploy a new definition before you publish rules for it. The console reminds you.

The [admin client](admin.md) works with this server too. Set `baseUrl` to the address of the server and `/api`. A key can also have the role `emergency-operator`, for a script that switches something off, or `segment-sync`, for a tool that [keeps a list of people up to date](segments.md#members-from-another-tool). No key can write, approve or publish a change request.

### See what is used

The overview of a project shows how many features are on in each environment, for everyone or for some. That comes from the published rules.

It also shows how often features are used, and which ones nobody uses. The server cannot know that by itself, because your application decides features without asking it. [`trackExposure`](orchestration.md#report-exposure) tells your code about each use. Count them, and send the counts now and then with the same key:

```ts
import { trackExposure } from '@joinbud/gate/orchestration';

let uses: Record<string, number> = {};
const used = trackExposure(scope, ({ key }) => {
  uses[key] = (uses[key] ?? 0) + 1;
});

// Where the feature takes effect:
used('checkout.express');

setInterval(async () => {
  if (Object.keys(uses).length === 0) return;
  const body = JSON.stringify({ uses });
  uses = {};
  await fetch('https://gate.example.com/api/projects/shop/environments/production/usage', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body,
  }).catch(() => undefined); // The counts of this minute are lost.
}, 60_000);
```

- A tracker reports each value of a feature once. With one tracker for each visit you count visits, and with one for each request you count requests.
- The server adds the counts to the current day, in UTC, and keeps 90 days. It stores the feature, the number and whether the key is one for clients or for servers, and nothing about the user. Features it has no definition for are left out.
- For a tenant, send them to `…/environments/production/tenants/acme/usage`. The numbers of an environment include its tenants for people whose role is for all tenants.
- Everybody can read a key of the role `app-client`, and can send wrong counts with it. Use the numbers to find features to clean up, not to bill anybody.

### People and roles

An administrator adds people and sends each of them a link, with which they choose a password. The link works once, for 72 hours. Administrators manage people, keys and projects. What somebody may do with rules depends on roles, for a project or one of its environments or tenants:

| Role                 | May, besides reading                                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `viewer`             | Nothing                                                                                                            |
| `developer`          | Write and simulate change requests, see and delete [seen users](identities.md#seen-users)                          |
| `reviewer`           | Simulate and approve change requests, read the audit log                                                           |
| `release-operator`   | Publish, plan and roll back, change members of [lists](segments.md), see and delete seen users, read the audit log |
| `emergency-operator` | Set and lift kill switches, read the audit log                                                                     |
| `tenant-admin`       | Everything above, in one tenant                                                                                    |
| `organization-admin` | Everything above, and change the definitions                                                                       |

Without a role somebody sees nothing, except projects that are open. Whoever creates a project owns it and gets `organization-admin` in it. Nobody can approve a change request they worked on, so production needs a second person. If you work alone, set the number of approvals of `production` to 0 on the page **Settings** of the project.

A role for a project does not reach into its tenants, unless you choose all tenants when you give it.

### Settings of a project

The page **Settings** has what belongs to the project as a whole:

- **Owner** is the person to ask about the project. It gives no rights.
- **Who can see it** is by default only people with a role. You can open the project to everybody who can sign in. They read it like a viewer, but not its tenants. Nobody sees it without an account, and API keys get nothing from it.
- **Reviews** sets how many people approve a change request in each environment.
- **Segments** says whether they belong to [each environment or to the project](segments.md#where-segments-belong), and whether members of lists need a review.
- **Days until a feature is stale** is used by the page [Lifecycle](#find-features-to-remove).
- **Import and compare** takes the features and attributes of your code as JSON, from a file or pasted. It shows what is new, changed or removed before you replace anything.
- **Export** copies or downloads them. Published rules are not part of it.

Only administrators change the owner, who can see the project, and the reviews. An `organization-admin` of the project can import.

### Change, review and plan

Every change of rules is a **change request**. The [HTTP interface](http.md) and the packages call it a [draft](control-plane.md#drafts).

- Give it a title and a description, so that a reviewer knows why. A later edit of either needs the approvals again.
- **Publish later** plans it for a time. Where nobody has to approve, you can choose the time in the form of the feature.
- **Scheduled** lists what is planned, the next one first. The server publishes it within some seconds of that time. If other content was published in the meantime, it stays open instead, and the audit log says so.
- **Closed** keeps what was published or closed, with its differences.

### Compare

The page **Compare** of a project answers three questions:

| Tab              | What it shows                                                                        |
| ---------------- | ------------------------------------------------------------------------------------ |
| **Environments** | Features whose rules differ between two environments                                 |
| **One feature**  | The rules of one feature in every environment                                        |
| **People**       | What two described people get in one environment, and why. The server stores nothing |

"Copy to production" makes a change request for `production` with the rules of the other environment. It is reviewed like any other, and does not touch kill switches.

### Decide who gets what

The console has a page for each part of the engine that decides about features. You set them in the form of a feature, and see them together here:

| Page            | What it shows                                                                                                                                                                                         |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Targeting**   | [Attributes](targeting.md) with the rules that use them, [capabilities](definitions.md#capabilities) with the features that need them, and all published rules in words                               |
| **Segments**    | [Groups of people](segments.md) with a name, by rules or as a list. They are on the page of an environment unless the project shares them                                                             |
| **Identities**  | [One person](identities.md): what they get and why, and a value of their own. It is on the page of an environment                                                                                     |
| **Experiments** | [Different values for a share of people](experiments.md), and what they do afterwards. With **Metrics**, it is on the page of an environment                                                          |
| **Labs**        | Features that [users choose for themselves](labs.md), who may choose, and a preview of the list for somebody you describe. Your application stores the choices, and does not send them to this server |
| **Relations**   | Features that need others, and groups of which only one feature is active. It warns if an environment gives somebody a feature while another one that it needs is off for everyone                    |
| **Visibility**  | Where each feature is decided, what clients receive, and which uses are counted                                                                                                                       |
| **Test**        | What every feature decides for somebody you describe, and why                                                                                                                                         |

You see only environments that you may read. An attribute is a fact about a user, such as `plan`. The server knows its name and type, so that it can check rules, but not the values of your users, unless you let it [keep the users it sees](identities.md#seen-users).

While you type a value, the console suggests the ones that your project already uses: in published rules, in the definitions of features and in saved tests. You can enter any other value too.

### Decide what clients know

Each feature has one of three [visibilities](security.md#what-reaches-the-browser). The page **Visibility** lists them, and shows the exact configuration that clients of an environment receive.

| In the console           | Value             | What a client receives           |
| ------------------------ | ----------------- | -------------------------------- |
| Client and server decide | `client-resolved` | The rules, which are then public |
| Only the server decides  | `server-resolved` | The result, without the rules    |
| Stays on the server      | `server-only`     | Nothing                          |

There is no value for the client alone. The server has the rules of every feature, and gets the same result as the client for the same user.

The page also shows how many uses came from clients and from servers, and has a switch for each feature. With the switch off, the server drops new counts of the feature and keeps the old ones. It changes nothing about who gets the feature.

### Find features to remove

The page **Lifecycle** of a project puts each feature into one group:

| Group                 | Meaning                                                                               |
| --------------------- | ------------------------------------------------------------------------------------- |
| Can be removed        | Stale, and no application used it. Remove it from the code first                      |
| Stale, but still used | Applications still ask for it                                                         |
| Stale                 | Not changed for 30 days or the number you set, or its review is due. Nobody counts it |
| New                   | No environment has rules for it                                                       |
| Live                  | It has rules and changed lately                                                       |
| Permanent             | You marked it with "It stays for good" in its form. That is the tag `permanent`       |

The server does not read your code. It knows only the uses that applications [send](#see-what-is-used), of at most 90 days. If none send any, or you may not see an environment, the page never says that a feature can be removed.

### Test before you publish

On the page **Test** you describe somebody: the user, the tenant, attributes, capabilities, choices in Labs and the time. It shows the value of every feature, the reason, and each step that led to it. You can compare an environment with another one, or with a change request. The browser works it out with the same engine that applications use, so nothing is published or counted.

Save a person with the values that some features should have, such as "somebody with the plan `pro` gets `reports.export`". The console checks the saved tests of an environment with every change request, and shows the ones that fail to the people who review it. **They never stop a change request,** because a change can be intended.

- Saving needs the role `developer` or another one that writes change requests. Everybody who may read the environment sees the tests.
- A test of a tenant is only visible to people who may read that tenant.
- The server stores what you typed. Use invented people, and no real names or identifiers.
- An environment has at most 200 tests.

### Open it to your team

The server speaks HTTP. Put a proxy with TLS in front of it, such as the one you already have:

```sh
joinbud gate serve --data /var/lib/gate/gate.db --public-url https://gate.example.com --trust-proxy
```

- **`--public-url`** is the address that people open. The server accepts changes from the console only when they come from there. With `https`, its cookie is never sent without encryption.
- **`--trust-proxy`** takes the address of a caller from the last entry of `X-Forwarded-For`. Without it, everybody behind the proxy shares one limit for failed sign-ins. Use it only if the server can be reached through the proxy alone.
- **`--listen 0.0.0.0:4680`** accepts connections from other machines, for example from a proxy on another one. It needs `--public-url`.

Let your system start the program again after a crash, as with any other service.

### Operate it

```sh
joinbud gate backup copy.db --data /var/lib/gate/gate.db
```

```sh
joinbud gate reset-password ann --data /var/lib/gate/gate.db
```

`backup` copies the database while the server runs. To restore, stop the server and start it with the copy. Then follow [the steps after a restore](#back-up-and-restore). `reset-password` prints a link with which an administrator gets back in. Both need access to the file.

The page **Audit log** of an environment lists every change of its rules, and checks the hashes of the log. The one of the project has all environments and tenants whose log you may read. Both can be filtered by person, action, feature and time, and exported as CSV or JSON. **Journal** lists what administrators did: people, roles, keys, saved tests, and projects with their settings and definitions. **History** shows how many applications have the newest revision, if they [report it](control-plane.md#propagation).

### Limits of the server

- It runs as one process on one machine, because the data is in one SQLite file. PostgreSQL is not supported.
- Sign-in is by name and password. There is no single sign-on and no second factor. Limits on failed sign-ins count per address. An attacker with many addresses is slowed down, not stopped, so do not open the console to the internet without a further barrier.
- The console does not refresh by itself. Reload the page to see what others changed. A change that is based on something older is refused, so nobody overwrites the work of others.
- It sends no notifications and has no webhooks.
- Projects, environments and tenants cannot be deleted. People can be disabled, not deleted.
- The journal has no hashes, unlike the audit log.
- There is no container image. The program runs on macOS and Linux for ARM and x64, and on Windows for x64.
- It is new and not proven in production.

## Embed the control plane

The control plane is also a library for your own server.

```layers Who supplies what
# Clients | Browsers, apps and other servers
- [HTTP provider](providers.md): Included. Polls, retries and keeps the last good configuration
# * Your server | A process that you already run
- [HTTP handler](http.md): Included. You mount it at a path
- [Control plane](control-plane.md): Included. Drafts, reviews, publication, audit log
- [Console](admin.md): Included, as a plain React component for a page of yours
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

This section is about processes of your own with an embedded control plane, or with an engine that follows one. Each process has its own engine, and all of them follow the database. They need no connection to each other:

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

**The database.** With an embedded control plane the tables are yours, and no package changes them. `checkControlStore` tells you if a new version stores something your adapter loses.

## What you are responsible for

With the JoinBud Gate server, sign-in, permissions, planned publications and limits on failed sign-ins are included. The rest of this list applies to it as well.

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
