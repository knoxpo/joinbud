# joinbud compute

Check, inspect or link [Rust compute](../compute.md) crates.

```sh
joinbud compute check <crate>...
joinbud compute inspect <crate>... [--json]
joinbud compute build <crate>... [--out <file>] [--optimize[=<wasm-opt>]]
```

## Flags

| Flag                      | Subcommand | Effect                                                                                            |
| ------------------------- | ---------- | ------------------------------------------------------------------------------------------------- |
| `--json`                  | `inspect`  | Print the whole contract as JSON                                                                  |
| `--out <file>`            | `build`    | Output file, relative to the current directory. Defaults to `.joinbud/compute/build/compute.wasm` |
| `--optimize[=<wasm-opt>]` | `build`    | Run Binaryen's `wasm-opt`, from the `PATH` or the path given after `=`                            |

## Behaviour

`check` and `inspect` compile nothing; `build` runs `cargo`.

`joinbud compute check` reads each crate and prints one line per crate with its number of exported functions. Every item marked `#[export]` or `#[derive(ComputeType)]` that cannot cross the boundary is printed as `path:line:column: reason`, and so are generated bindings in `.joinbud/compute` that no longer match the crate.

`joinbud compute inspect` prints each binding: its id, its TypeScript name and types, and its error type.

`joinbud compute build` links every exported function of the named crates into one WebAssembly module and prints the file's path and size, then one export id per line. It reads the module's own export list back and fails unless it is exactly those ids. `--optimize` fails when `wasm-opt` is missing. The folder of `--out` must exist. Use the module with `provideCompute` when you host it yourself, or in tests. It differs from `joinbud build`, which links only the functions the bundled application calls: this command does no liveness analysis, does not run `wasm-opt` unless asked and writes no manifest. It needs `cargo` and the `wasm32-unknown-unknown` target.

## Examples

```sh
joinbud compute check crates/pricing
joinbud compute inspect crates/pricing --json
joinbud compute build crates/pricing --out dist/pricing.wasm --optimize
```

## Exit status

`check` exits with 1 when any item cannot be bound or any binding is stale, so it can run in CI. `build` fails when no crate has an exported function, `cargo` fails or the exports do not match.
