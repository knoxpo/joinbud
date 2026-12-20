# joinbud routes

Write or verify the saved route contract.

```sh
joinbud routes generate
joinbud routes check
```

## Flags

None.

## Behaviour

`joinbud routes generate` writes `.joinbud/routes.ts` from `joinbud.routes.json` in the current directory and prints the new revision. `joinbud routes check` verifies the saved file without writing it. `joinbud check` and the bundler plugins generate routes too. See [Route generation](../compiler.md#route-generation).

## Examples

```sh
joinbud routes generate
joinbud routes check
```

## Exit status

`generate`: 0 when the contract was written. `check`: 0 when the saved file is present and current, 1 when it is missing or out of date.
