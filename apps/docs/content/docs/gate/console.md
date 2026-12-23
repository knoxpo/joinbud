# The console

`joinbud gate serve` has a web console. This page goes through what you do in it from day to day. [Self-hosting](self-hosting.md#the-joinbud-gate-server) shows how to start the server, connect an application and give people roles.

```layers Where to find what
# Project | What all environments share
- Overview: What is on, what is used, and what is unhealthy
- Features: What your code can ask for
- Who gets what: Targeting, Labs, relations, visibility and tests
- Project: Environments, tenants, a [calendar](schedules.md#see-what-is-planned), [pipelines](releases.md), [integrations](integrations.md), the audit log and settings
# * Environment | Where the rules are
- Features, [segments](segments.md) and [identities](identities.md): Who gets what here
- Changes: Change requests, what is planned, history and the audit log
- Data: [Experiments and metrics](experiments.md), and [integrations](integrations.md) with a warehouse and cohorts
```

## Install it as an app

The console can run in a window of its own, on computers and phones. In Chrome or Edge, choose **Install** in the address bar. In Safari, choose **Add to Dock** or **Add to Home Screen**.

Browsers offer this for `localhost` and for addresses with HTTPS, see [Open it to your team](self-hosting.md#open-it-to-your-team). The app needs the server. When it cannot be reached, the app opens and says so. It keeps only the files of the console on the device, and nothing about your projects.

## Settings of a project

The page **Settings** has what belongs to the project as a whole:

- **Owner** is the person to ask about the project. It gives no rights.
- **Who can see it** is by default only people with a role. You can open the project to everybody who can sign in. They read it like a viewer, but not its tenants. Nobody sees it without an account, and API keys get nothing from it.
- **Reviews** sets how many people approve a change request in each environment.
- **Segments** says whether they belong to [each environment or to the project](segments.md#where-segments-belong), and whether members of lists need a review.
- **Days until a feature is stale** is used by the page [Lifecycle](#find-features-to-remove).
- **Import and compare** takes the features and attributes of your code as JSON, from a file or pasted. It shows what is new, changed or removed before you replace anything.
- **Export** copies or downloads them. Published rules are not part of it.

Only administrators change the owner, who can see the project, and the reviews. An `organization-admin` of the project can import.

## Change, review and plan

Every change of rules is a **change request**. The [HTTP interface](http.md) and the packages call it a [draft](control-plane.md#drafts).

- Give it a title and a description, so that a reviewer knows why. A later edit of either needs the approvals again.
- **Publish later** plans it for a time. Where nobody has to approve, you can choose the time in the form of the feature.
- **Scheduled** lists what is planned, the next one first. The server publishes it within some seconds of that time. If other content was published in the meantime, it stays open instead, and the audit log says so.
- **Calendar** shows a month with everything that changes by itself. A feature can also [start, end or repeat](schedules.md) without a change request for each time.
- **Closed** keeps what was published or closed, with its differences.

## Find an entry

Long lists have a **Filters** button: features, change requests, the lifecycle, the audit log and the journal. Choose a field, then one or more values. Nothing changes until you press **Apply**.

- Each filter that applies is a tag under the button. Click its value to change it, or the cross to remove it.
- One filter accepts any of its values. Several filters must all fit.
- The address of the page has the filters, so you can reload it or send it to somebody. They see what their own role allows.

The audit log and the history are timelines with a heading for each day. Rest the pointer on a name to see more about it: the roles of a person and what they did last, who gets a feature, the revision of an environment, or the state of a change request. A card asks the server when it opens, and shows only what you may see. A person's name also opens with a click or a tap.

## Compare

The page **Compare** of a project answers three questions:

| Tab              | What it shows                                                                        |
| ---------------- | ------------------------------------------------------------------------------------ |
| **Environments** | Features whose rules differ between two environments                                 |
| **One feature**  | The rules of one feature in every environment                                        |
| **People**       | What two described people get in one environment, and why. The server stores nothing |

"Copy to production" makes a change request for `production` with the rules of the other environment. It is reviewed like any other, and does not touch kill switches.

## Decide who gets what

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

## Decide what clients know

Each feature has one of three [visibilities](security.md#what-reaches-the-browser). The page **Visibility** lists them, and shows the exact configuration that clients of an environment receive.

| In the console           | Value             | What a client receives           |
| ------------------------ | ----------------- | -------------------------------- |
| Client and server decide | `client-resolved` | The rules, which are then public |
| Only the server decides  | `server-resolved` | The result, without the rules    |
| Stays on the server      | `server-only`     | Nothing                          |

There is no value for the client alone. The server has the rules of every feature, and gets the same result as the client for the same user.

The page also shows how many uses came from clients and from servers, and has a switch for each feature. With the switch off, the server drops new counts of the feature and keeps the old ones. It changes nothing about who gets the feature.

## Find features to remove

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

## Test before you publish

On the page **Test** you describe somebody: the user, the tenant, attributes, capabilities, choices in Labs and the time. It shows the value of every feature, the reason, and each step that led to it. You can compare an environment with another one, or with a change request. The browser works it out with the same engine that applications use, so nothing is published or counted.

Save a person with the values that some features should have, such as "somebody with the plan `pro` gets `reports.export`". The console checks the saved tests of an environment with every change request, and shows the ones that fail to the people who review it. **They never stop a change request,** because a change can be intended.

- Saving needs the role `developer` or another one that writes change requests. Everybody who may read the environment sees the tests.
- A test of a tenant is only visible to people who may read that tenant.
- The server stores what you typed. Use invented people, and no real names or identifiers.
- An environment has at most 200 tests.

## See what is used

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

## Next

- [Release pipelines](releases.md): bring a value to more and more people, step by step.
- [Integrations](integrations.md): webhooks, Slack and alerts of your monitoring.
- [Security](security.md): what reaches a browser, and what is stored about people.
