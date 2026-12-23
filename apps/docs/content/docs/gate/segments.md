# Segments

A [segment](targeting.md#segments) is a group of people with a name. This guide shows how the [JoinBud Gate server](self-hosting.md#the-joinbud-gate-server) manages them, and how lists get their members from a file or from another tool.

```steps From a tool to a decision
# A list of people | From a file, from the console, or from Amplitude, Mixpanel, Twilio Segment or your own code
# The server | Stores the ids and makes a new revision
# The application | Loads the configuration with the ids, as with every other change
# The decision | Your application looks the id up by itself. It asks nobody
```

## Before the first segment

Applications with a version of `@joinbud/gate` from before segments refuse a configuration that has one. They keep the last configuration they have, so they also miss later kill switches. Update them first. The console reminds you.

## Where segments belong

| Setting             | What it means                                                                            |
| ------------------- | ---------------------------------------------------------------------------------------- |
| In each environment | The default. `development` and `production` have segments of their own                   |
| In the project      | All environments share them. A change reaches every environment at once, or none of them |

An administrator chooses on the page **Settings** of the project. The choice is final once the project has a segment.

Shared segments have reviews, a history and an audit log of their own. They need at least as many approvals as the strictest environment, because they reach all of them. Their members need a review as soon as one environment asks for that. If one environment cannot use a change, for example because one of its features still needs a segment that you remove, the server publishes nothing and says which environment it is. Open change requests of the environments stay valid. In the [HTTP interface](http.md), shared segments are the environment `*`.

## Rules and lists

- **Rules** use the same conditions as features. A change is a change request, with its approvals, and can be planned or rolled back.
- **A list** has the ids of users, visitors or tenants. The list itself is created by a change request. After that its members change at once, without a review, because they often change every hour. A setting of the environment makes members need a review too.

A rollback does not bring back old members. It keeps those of now, unless the list was deleted in the meantime.

A list has up to 50,000 members, and all lists of a configuration together up to 500,000. Every application loads all of them, so prefer a rule where one is possible.

## Members from a file

Open a list in the console and choose a CSV file. Your browser reads it, and shows the columns and what would be added and removed. Only the ids of the column you choose are sent to the server.

## Members from another tool

Create an API key with the role `segment-sync` for the environment. It changes the members of lists that already exist, and can do and read nothing else. For shared segments, create it for the shared segments.

The address of a list is:

```text
https://gate.example.com/api/projects/shop/environments/production/segments/beta-testers
```

| Tool           | Address       | How it sends the key                                                     |
| -------------- | ------------- | ------------------------------------------------------------------------ |
| Amplitude      | `…/amplitude` | Header `Authorization: Bearer <key>`. Cohort webhook with `user_id`      |
| Mixpanel       | `…/mixpanel`  | Basic authentication: any user name, the key as password. Cohort webhook |
| Twilio Segment | `…/segment`   | Header `Authorization: Bearer <key>`. Engage audience to a webhook       |
| Anything else  | `…/members`   | Header `Authorization: Bearer <key>`. See below                          |

> These three were built from the documentation of the tools and tested with its examples, not with accounts there. Try yours with a list that no feature uses.

- The ids must be the ones your application passes as `subjectId`. For Amplitude that is `user_id`, for Mixpanel `mixpanel_distinct_id`, and for Twilio Segment `userId`.
- The server collects these changes and applies them together, 10 seconds after the last one and at most 5 minutes after the first. So a tool that sends one request for each person does not make thousands of revisions.
- If a list was removed or needs reviews by then, nothing changes, and the audit log says that it failed. The same happens to what a key sent before you revoked it.
- Up to 50,000 ids fit in one request, and 64 MiB of changes can wait for an environment.

For any other tool or your own code, send ids to `…/members`:

```sh
curl https://gate.example.com/api/projects/shop/environments/production/segments/beta-testers/members \
  -H "Authorization: Bearer $GATE_KEY" -H "Content-Type: application/json" \
  -d '{ "add": ["user-7"], "remove": ["user-3"] }'
```

`replace` sets the whole list. This works at once, and answers with the number of members, and of those added and removed. A request that changes nothing makes no revision, so it is safe to repeat. A request may have 8 MiB.

## What is stored

The server stores the ids of a list once, and refers to them by a hash. The audit log has numbers and who changed them, and no ids. Old members are deleted about a day after nothing uses them any more, with the next change of a list in the project. Copies stay in your backups, and in applications until they load the next revision.

Use internal ids. An email address in a list is personal data in every place that loads the configuration. See [Security](security.md).

**Clients never receive a list.** A feature that clients decide by themselves can use a segment with rules, which is then public, but not a list. The server refuses to publish that.
