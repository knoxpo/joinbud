# @joinbud/features-cli

The command `joinbud-features` checks, compares and publishes configuration files of [@joinbud/features](https://github.com/knoxpo/joinbud/tree/main/packages/features). It works on files alone. No server is involved.

`features.json` defines the features, and `draft.json` is the configuration you want:

```json
{
  "schemaVersion": 1,
  "id": "default",
  "attributes": {},
  "features": { "app.export": { "kind": "boolean", "default": false, "safeDefault": false } }
}
```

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

```sh
joinbud-features validate features.json draft.json
joinbud-features publish features.json draft.json --to live.json --expect 0

echo '{ "environment": "production", "subjectId": "u-1" }' > context.json
joinbud-features explain features.json live.json app.export --context context.json

# After editing draft.json:
joinbud-features diff live.json draft.json
joinbud-features publish features.json draft.json --to live.json --expect 1
joinbud-features rollback features.json live.json --to-revision 1 --expect 2
```

| Command                                                                                     | Use                                                                      |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `validate <manifest> <config>`                                                              | Check a project configuration                                            |
| `explain <manifest> <config> <feature> --context <file> [--now <ms>]`                       | Show how one decision is made                                            |
| `diff <old> <new>`                                                                          | List changed policies, and rollouts that move people                     |
| `simulate <manifest> <old> <new> --contexts <file> [--now <ms>]`                            | List decisions that change for a JSON list of contexts                   |
| `publish <manifest> <draft> --to <file> --expect <revision> [--lift-kill-switch <feature>]` | Put a draft into effect                                                  |
| `rollback <manifest> <file> --to-revision <n> --expect <revision>`                          | Publish earlier content again                                            |
| `stale <manifest> [config] [--now <ms>]`                                                    | List features that are due for review or removal                         |
| `doctor`                                                                                    | Check the runtime, and whether the current directory can be published to |
| `generate <manifest>`                                                                       | Print the manifest as canonical JSON                                     |

Every command takes `--json`. Results go to stdout and errors to stderr, as JSON too with `--json`. The exit code is 0 for success, 1 when a check failed or an operation was refused, and 2 for wrong usage. `diff`, `simulate` and `stale` exit with 0 whatever they find, so test their JSON in a script.

**A manifest** is a `.json` file, or a `.ts`, `.js` or `.mjs` module that exports the result of `defineFeatures` as `definitions` or by default. **Loading a module runs its code**, with your permissions. Use only modules you trust, or a JSON manifest made with `generate`.

**Time** comes from `--now`, else from `nowMs` in the context, else from the system clock. The output states a time taken from the clock.

## Publishing

- `--expect` is the revision you believe is in effect, or 0 when the file does not exist. If somebody published in the meantime, the command refuses. The new revision is one higher, whatever the draft says.
- The file is replaced in one step, so a reader sees the old or the new content, never a part. Every published revision is kept in `<file>.history/<revision>.json`, with the permissions the file has at that time.
- While a command changes the file, `<file>.lock` exists. A crash can leave it behind. The error then names it, and you delete it once you know that no other command is running. After that, check the revision and try again.
- Do not edit the published file. The next command would refuse, because clients that already have that revision never see the edit.

**Kill switches survive.** Somebody turned a feature off in an emergency, perhaps after your draft was written, and an old revision knows nothing about it. So `publish` refuses a draft that drops a kill switch in effect, or ends it earlier, unless you name the feature with `--lift-kill-switch`. `rollback` keeps the kill switches in effect now, and does not bring back those of the old revision, whose emergencies are over. A kill switch whose `killSwitchUntilMs` has passed is not in effect.

`rollback` restores only the policies. The expiry stays that of the current revision, because the old one has often passed. So it refuses while the current revision is expired, and `publish` refuses a draft that is. It also refuses while a kill switch is in effect for a feature that the manifest no longer defines, because older builds may still have the feature. First publish a draft that names it with `--lift-kill-switch`.

## Limits

- Node 18.20 or later. `.ts` manifests need a Node that runs TypeScript, such as 22.18 or later. `doctor` tells.
- Only project configurations. `explain` and `simulate` treat every tenant as having set nothing. Use `parseTenantConfig` from `@joinbud/features/schema` for those of tenants.
- `diff` does not validate. The output of `diff --json` contains policies, and that of `explain` shows how they are built.
- The lock works between processes that see the same file system. Some network file systems do not support it reliably.
- A power failure right after a publication may undo it. Read the revision again afterwards.
- Anybody who can write to the directory can change the file and its history. Use [@joinbud/features-server](https://github.com/knoxpo/joinbud/tree/main/packages/features-server) when you need permissions, approvals or an audit log.
