# joinbud test

Run the project's tests or benchmarks.

```sh
joinbud test
joinbud bench
```

## Flags

None.

## Behaviour

Runs the `test` or `bench` script from `package.json` with `bun run`. A new project defines `test` as `bun test tests` and `bench` as `bun scripts/bench.ts`.

## Examples

```sh
joinbud test
joinbud bench
```

## Exit status

The script's status. The command fails if the script is missing or is itself `joinbud test` or `joinbud bench`.
