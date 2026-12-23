# joinbud routes

Write, verify or list the routes of an app.

```sh
joinbud routes generate
joinbud routes check
joinbud routes inspect [--json]
```

## Flags

| Flag     | Subcommand | Effect                   |
| -------- | ---------- | ------------------------ |
| `--json` | `inspect`  | Print the routes as JSON |

## Behaviour

`joinbud routes generate` writes `.joinbud/routes.ts` from `joinbud.routes.json` in the current directory and prints the new revision. `joinbud routes check` verifies the saved file without writing it. `joinbud check` and the bundler plugins generate routes too. See [Route generation](../compiler.md#route-generation).

`joinbud routes inspect` lists the routes and their outlets, read from the source without running it.

## Examples

```sh
joinbud routes generate
joinbud routes check
```

## Exit status

`generate`: 0 when the contract was written. `check`: 0 when the saved file is present and current, 1 when it is missing or out of date.
