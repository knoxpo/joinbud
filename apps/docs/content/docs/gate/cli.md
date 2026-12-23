# Command line

`joinbud gate` checks, compares and publishes configuration files. This page describes every command, the files it writes and how to use it in continuous integration. It works on files alone, without a server. Use [the JoinBud Gate server](self-hosting.md#the-joinbud-gate-server) when you need a web interface, permissions, reviews or an audit log. `joinbud gate serve` starts it.

It is the Gate component of the [JoinBud CLI](../cli/index.md). Install the CLI once per machine, and Gate in the project:

::pm add -g @joinbud/cli

::pm add @joinbud/gate

The project needs no other JoinBud package. `joinbud gate` runs its commands inside the project's own `@joinbud/gate`, so they follow exactly the rules of the version your application uses. It looks for the package in the current directory and those above it.

The commands need Node 18.20 or later on your `PATH`. Without Node, they run in Bun.

[`joinbud gate init`](../cli/gate.md#set-up-a-project) writes the first definitions and a first draft into the current directory. Together with the commands of the server, it is the only one that works before `@joinbud/gate` is installed.

`joinbud gate --help` lists the commands, and `joinbud gate <command> --help` explains the options of one.

## Files

**A manifest** contains your [definitions](definitions.md). It is a `.json` file, or a `.ts`, `.mts`, `.js` or `.mjs` module that exports the result of `defineFeatures` as `definitions` or as its default export.

> Loading a module runs its code, with your permissions. Use only modules you trust, or a JSON manifest made with `generate`.

A `.ts` manifest needs a runtime that loads TypeScript, such as Node 22.18 or later. `doctor` tells whether yours does.

```json
{
  "schemaVersion": 1,
  "id": "default",
  "attributes": {},
  "features": {
    "app.export": { "kind": "boolean", "default": false, "safeDefault": false }
  }
}
```

**A configuration** is a complete [project configuration](configuration.md). A draft is a file you edit. A published file is one that `publish` wrote, and you do not edit it.

```json
{
  "schemaVersion": 1,
  "revision": 1,
  "project": "shop",
  "environment": "production",
  "manifestId": "default",
  "features": {
    "app.export": {
      "ruleAssignments": [
        {
          "id": "first",
          "rollout": {
            "key": "export",
            "identity": "subjectId",
            "percentageBps": 1000,
            "value": true
          }
        }
      ]
    }
  }
}
```

**A context** is the JSON form of the object you pass to `features.scope`, for example `{ "environment": "production", "subjectId": "user-1" }`.

## A first release

```sh
joinbud gate validate features.json draft.json
joinbud gate publish features.json draft.json --to live.json --expect 0

# Later, after editing draft.json:
joinbud gate diff live.json draft.json
joinbud gate publish features.json draft.json --to live.json --expect 1

# Return to the policies of revision 1, as revision 3:
joinbud gate rollback features.json live.json --to-revision 1 --expect 2
```

## Output and exit codes

Results go to stdout, errors to stderr. With `--json`, which every command takes, both are JSON. An error is then `{ "error": "...", "issues": [...] }`.

| Exit code | Meaning                                                                                   |
| --------- | ----------------------------------------------------------------------------------------- |
| 0         | Success                                                                                   |
| 1         | A check failed, a file could not be used, or an operation was refused                     |
| 2         | Wrong usage, such as an unknown command or option, or a manifest with another file ending |

`diff`, `simulate` and `stale` exit with 0 **whatever they find**. Test their JSON in a script.

`explain`, `simulate` and `stale` take the time from `--now` in Unix milliseconds, else from `nowMs` in the context, else from the system clock. The text output states a time taken from the clock. `publish` and `rollback` always use the system clock.

## Commands

### validate

```sh
joinbud gate validate <manifest> <config>
```

Checks a project configuration against the definitions. Exits with 1 and lists every problem with its path when it is not valid.

### explain

```sh
joinbud gate explain <manifest> <config> <feature> --context <file> [--now <ms>]
```

Shows how one decision is made, step by step, with the bucket of each rollout. Of the context it prints only the time.

```text
app.export: false
Status: resolved, reason: default, source: definition, revision: 1
Time: 1780304400000
  expiry: pass
  rule: match first
  rollout: miss export (bucket 5859)
  candidate: match default
```

### diff

```sh
joinbud gate diff <old> <new>
```

Lists the features whose policy differs, and warns about rollouts that take a value from people or give them another one. It needs no manifest and does not validate.

### simulate

```sh
joinbud gate simulate <manifest> <old> <new> --contexts <file> [--now <ms>]
```

Evaluates every feature for a JSON list of contexts with both configurations, and lists the decisions that change. The contexts must name the environment of the configurations.

### publish

```sh
joinbud gate publish <manifest> <draft> --to <file> --expect <revision> [--lift-kill-switch <feature>]
```

Validates a draft and puts it into effect in `<file>`. `--expect` is the revision you believe is there, or 0 when the file does not exist. If somebody published in the meantime, the command refuses. The new revision is one higher, whatever the draft says.

It also refuses a draft that:

- has already expired,
- is for another project or environment than the file,
- drops a kill switch that is in effect, or ends it earlier. Name the feature with `--lift-kill-switch` if you mean it. Repeat the option for several features. A name whose switch the draft does not lift is refused too.

### rollback

```sh
joinbud gate rollback <manifest> <file> --to-revision <n> --expect <revision>
```

Publishes the policies of an earlier revision as a new one. Only the policies return: the expiry stays that of the current revision. Kill switches in effect now are kept, and those of the old revision do not come back.

It refuses when the current revision has expired, when the old policies no longer fit the definitions, and when a kill switch is in effect for a feature that the manifest no longer defines, because older builds may still contain it. In that last case, first publish a draft without the feature, and pass `--lift-kill-switch <feature>`.

### stale

```sh
joinbud gate stale <manifest> [config] [--now <ms>]
```

Lists features that are due for review or removal, with their owners and the reasons. With a configuration it also finds policies that no longer decide anything. See [Lifecycle](lifecycle.md).

### doctor

```sh
joinbud gate doctor
```

Shows the version of the runtime, whether it loads `.ts` manifests, and whether the current directory can be published to. It tests that with a temporary directory, which it removes. Exits with 1 when publishing would not work.

### generate

```sh
joinbud gate generate <manifest>
```

Prints the manifest as canonical JSON: sorted fields and no spaces, so the same definitions always give the same text. Use it to turn a TypeScript manifest into a file for other tools.

## What publishing writes

| Path                             | Contents                                                                                       |
| -------------------------------- | ---------------------------------------------------------------------------------------------- |
| `<file>`                         | The configuration in effect. Replaced in one step, so a reader sees the old or the new content |
| `<file>.history/<revision>.json` | Every published revision. `rollback` reads it, so keep it with the file                        |
| `<file>.lock`                    | Exists while a command changes the file                                                        |

- A crash can leave the lock behind. The next error names it. Delete it once you know that no other command is running, then check the revision and try again.
- Do not edit the published file. The next command refuses, because clients that already have that revision would never see the edit. Edit a draft and publish it.
- If the file is older than its history, the command refuses too, and names the file to restore.

## In continuous integration

Add the CLI to the development dependencies, so that every job uses the version in your lockfile:

::pm add -D @joinbud/cli

Check every change to a draft before it is merged. This script fails for an invalid draft, and for a changed rollout that moves people who already have a value:

```sh
set -e
npx joinbud gate validate features.ts draft.json
npx joinbud gate diff live.json draft.json --json > diff.json
jq -e '[.changes[].warnings[]] | length == 0' diff.json
```

A `.ts` or `.js` manifest from a pull request is code that this job runs. Give the job no secrets and no right to publish, or check a JSON manifest.

The last line sees rollouts only. A changed `assign`, condition, plain rule, eligibility or kill switch gives no warning, even when it takes a feature from everyone. Show the reviewer the output of `diff`, and that of `simulate` for contexts that matter to you.

`jq` is a separate tool. Leave out the last line if such changes are normal for you.

To publish from a pipeline, keep the published file and its history in a place that lasts, such as a mounted directory or a repository to which the job commits both. Pass the revision that the reviewer saw as `--expect`, not one that the job reads just before, or the check protects nothing. Allow one publishing job at a time: the lock works only between processes that see the same file system.

## Limits

- Project configurations only. `explain` and `simulate` treat every tenant as having set nothing.
- There are no permissions. Whoever can write to the directory can change the file and its history.
- `diff --json` prints policies, and `explain` shows how they are built. Treat logs with that output as internal.
- Some network file systems do not support the lock reliably.
- A power failure right after a publication may undo it. Read the revision again afterwards.
