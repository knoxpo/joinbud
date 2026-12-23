# Rust compute

Rust compute lets an application call functions written in Rust from TypeScript, with generated types and exact integers. It is optional and experimental. An application that does not enable it contains none of it: no WebAssembly, no loader, no worker.

Reach for it when a calculation is CPU-bound, needs exact 64-bit arithmetic, or already exists in Rust. Signals, services, forms and routing stay in TypeScript.

## When it helps and when it does not

A call crosses a boundary: arguments are validated and encoded, and the result is decoded. For small or data-heavy calls that cost is larger than the work. Measured on one machine (Apple M5 Max, Bun 1.4.5), against the same function in TypeScript:

| Work                              | TypeScript | Rust, `Sync` form | Rust, same thread | Rust, worker | Rust, native process |
| --------------------------------- | ---------: | ----------------: | ----------------: | -----------: | -------------------: |
| Multiply two integers             |    0.05 µs |           0.27 µs |           0.30 µs |        10 µs |                11 µs |
| Average of 1,000 numbers          |    0.56 µs |            1.2 µs |            1.2 µs |        11 µs |                11 µs |
| Average of 1,000,000 numbers      |     529 µs |            953 µs |            956 µs |     1,280 µs |             1,760 µs |
| The same as a `Float64Array`      |     546 µs |            718 µs |            718 µs |     1,080 µs |             1,400 µs |
| The same, kept inside the module  |     551 µs |            583 µs |            582 µs |       598 µs |               512 µs |
| 1,000,000 numbers in and out      |   3,730 µs |            963 µs |            965 µs |     1,530 µs |             2,690 µs |
| 2,000,000 rounds of 64-bit mixing |  84,800 µs |          2,340 µs |          2,340 µs |     2,350 µs |             2,350 µs |

The first four are slower in Rust because the arguments are copied into the module once and the work is no more than that copy: adding a million numbers takes the same time in both languages, so the copy is what is left. Pass large lists as a typed array, which needs no check of each element, and take them in Rust as a slice (`&[f64]`), which is read in place. The fifth row shows it: with the numbers already kept inside the module by an earlier call, nothing is copied and the time is within 6% of TypeScript. A `Buffer<f64>` in and out is about 3.9 times faster in Rust, and the last row about 36 times, because TypeScript needs `bigint` for 64-bit arithmetic. The `Sync` form saves the promise; timed alone in a tight loop a tiny call takes about 0.14 µs with it and 0.19 µs without, and the table's figures are higher because each workload there runs between others. The first call also pays about 1 ms to compile and start the module, and the first call with a large argument about 0.8 ms more while the module's memory grows. With 64 calls sent to the worker at once, each takes 0.9 ms on average; stopping a running call takes under 0.1 ms and the next call, on a new worker, 1.5 ms. In Chrome, Firefox and WebKit a tiny call takes 1 to 2 µs on the page's thread and 18 to 36 µs in the worker ([browser timings](https://github.com/knoxpo/joinbud/blob/main/benchmarks/iteration-2.7/compute-browser.json)). These are medians of 30 paired rounds; the [raw results](https://github.com/knoxpo/joinbud/blob/main/benchmarks/iteration-2.7/compute.json) are archived. Measure your own workload before moving it.

## Write the Rust side

A compute crate is an ordinary Rust library that depends on `joinbud-compute`. The crate is not on crates.io yet; depend on it from the Joinbud repository: `joinbud-compute = { git = "https://github.com/knoxpo/joinbud", tag = "..." }`, with the tag of the Joinbud version you use, or `rev = "..."` for one commit. The build reads the dependency through `cargo metadata`, so a `[dependencies.joinbud-compute]` table or a workspace dependency works as well. Mark functions with `#[export]` and the structs and enums they take or return with `#[derive(ComputeType)]`:

```rust
use joinbud_compute::{ComputeType, export};

#[derive(ComputeType)]
pub struct TotalInput {
    /// Number of items.
    pub quantity: u32,
    /// Price of one item in minor currency units.
    pub unit_price_minor: i64,
}

/// Multiplies quantity by unit price without wrapping on overflow.
#[export]
pub fn calculate_total(input: TotalInput) -> Result<i64, String> {
    input
        .unit_price_minor
        .checked_mul(i64::from(input.quantity))
        .ok_or_else(|| "overflow".to_owned())
}
```

The attribute makes a function eligible. It does not put it in your application: only functions your bundled code still calls are compiled in.

| Rust                              | TypeScript                                     |
| --------------------------------- | ---------------------------------------------- |
| `bool`, `String`                  | `boolean`, `string`                            |
| `u8` `u16` `u32` `i8` `i16` `i32` | `number`, range-checked                        |
| `u64`, `i64`                      | `bigint`, exact                                |
| `f32`, `f64`                      | `number`                                       |
| `Vec<u8>`, `Buffer<u8>`           | `Uint8Array`                                   |
| `Vec<T>`, `Option<T>`             | `T[]`, `T \| null`                             |
| `Buffer<T>`, `T` a wider number   | matching typed array: `Float64Array`, ...      |
| struct with named public fields   | interface                                      |
| enum                              | union of `{ kind: 'Variant', ...fields }`      |
| `Result<T, E>`                    | resolves with `T`, rejects with `DOMAIN_ERROR` |

::demo tools-compute-values Pass a TypeScript value to parameters of different Rust types and see which accept it. An i64 needs a bigint and refuses a number, an integer refuses a fraction or a value out of its range, and Buffer takes only the matching typed array. A refused call fails with INPUT_INVALID before any Rust runs.

`usize`, references other than a `&[T]` parameter of numbers, generics, methods and `async` functions are not supported, and neither is a type that contains itself, directly or through other types; the build warns for each annotated item it skips, and `joinbud compute check <crate>` lists them without building. Add `#[serde(rename_all = "camelCase")]` to a struct to get camel-case field names in TypeScript. Function names are always camel-cased.

An enum's variants are unit variants or have named or positional fields. In TypeScript the variant is named by `kind`, with the Rust variant name: `Discount::Fixed { amount_minor }` is `{ kind: 'Fixed', amount_minor: 250n }`. Positional fields are named `0`, `1` and so on: `Figure::Rect(2.0, 3.0)` is `{ kind: 'Rect', 0: 2, 1: 3 }`. Use `#[serde(rename_all_fields = "camelCase")]` on the enum for camel-case field names. An enum as the error of a `Result` arrives as `error.details`, so application code can branch on its `kind`.

A parameter that is a list of numbers also accepts the matching typed array (`Vec<f64>` takes a `Float64Array`, `Vec<i32>` an `Int32Array`, and so on), which is copied in one step. A `Vec` result is a plain array.

When a function only reads a list of numbers, declare the parameter as a slice: `values: &[f64]`. TypeScript sees the same `number[]` that also accepts a `Float64Array`, but Rust reads the numbers where the call placed them instead of copying them into a `Vec` first. Only parameters can be slices, and only of numbers.

For a typed array in both directions, use `joinbud_compute::Buffer<T>`, where `T` is a number wider than a byte. It is a `Vec` in Rust (it dereferences to one, and a `Vec` converts with `.into()`) and the matching typed array in TypeScript: `Buffer<f64>` takes and returns a `Float64Array`, `Buffer<i64>` a `BigInt64Array`. The array is copied whole each way, so neither side keeps a view of the other's memory. A `Buffer` parameter refuses a plain array.

```rust
use joinbud_compute::{Buffer, export};

/// Every value multiplied by `factor`.
#[export]
pub fn scaled(values: Buffer<f64>, factor: f64) -> Buffer<f64> {
    values.iter().map(|value| value * factor).collect::<Vec<_>>().into()
}
```

`#[compute(max = N)]` on a `String`, `Vec` or `Buffer` parameter or field sets the longest value it accepts: UTF-8 bytes of a string, items otherwise. A longer value is refused in TypeScript before the call, with `INPUT_INVALID` and a message such as `argument 1: longer than 4`, and again in Rust when the arguments are decoded. Without a limit, a whole message is capped at 16 MiB.

```rust
#[export]
pub fn tally(#[compute(max = 4)] names: Vec<String>) -> u32 {
    names.len() as u32
}
```

## Enable it

List the crate in the Vite plugin and install the runtime:

```ts
import { joinbud } from '@joinbud/vite';

export default {
  plugins: [joinbud({ compute: ['./compute'] })],
};
```

Building needs `cargo` and the WebAssembly target: `rustup target add wasm32-unknown-unknown`. [`joinbud doctor`](cli/doctor.md) checks both. List as many crates as you need; a production build links them into one module.

Import the generated bindings from a virtual module named after the crate. Types are written to `.joinbud/compute/<crate>.d.ts`; include that folder in your `tsconfig.json`.

```ts
import { calculateTotal } from 'virtual:joinbud/compute/accounting';

const total = await calculateTotal({ quantity: 2, unitPriceMinor: 500n });
```

A binding returns a promise, so it cannot be the body of a `computed`. Use [`computeResource`](#as-a-resource) to bind one to signals.

### Without a promise

Every binding also has a `Sync` form that returns its value directly. Load the module once with `ready()`, then call it:

```ts
import { calculateTotalSync, ready } from 'virtual:joinbud/compute/accounting';

await ready();
const total = calculateTotalSync({ quantity: 2, unitPriceMinor: 500n });
```

A `Sync` call runs on the calling thread and throws a `ComputeError` where the promise form would reject. It takes no options: it cannot be cancelled, timed out or moved to the worker. Called before `ready()` has resolved, or after a panic replaced the instance, it throws `BACKEND_UNAVAILABLE`; await `ready()` again. A tiny call costs about half of what the promise form costs. It is not available through a native process. A Rust function may not be named `ready`, and two functions may not be named `x` and `x_sync`.

## What the build does

- **Development.** The dev server compiles one module per crate with every exported function and serves it. Saving a Rust file rebuilds it. A new version is published only when the whole rebuild succeeded, so a compile error leaves the previous version running and shows in the browser's error overlay. Functions you already imported keep working and reach the new code.
- **Production.** The build runs twice. The first pass finds which bindings survive tree shaking. The module is then compiled with exactly those and emitted as a hashed asset that the bindings load on first use. `joinbud/compute-manifest.json` lists them with the module's hash, the hash of the `Cargo.lock` that was linked (`lockSha256`) and a hash of the build configuration (`configSha256`). After linking, the build reads the module's own export list and fails if it is not exactly the functions the bundle calls. If no binding survives, the build contains no compute files at all.
- **Server builds** get their own module, with only the functions the server bundle calls, carried inside the bundle.
- **Loading.** A browser fetches the module on the first call. When the server sends it as `application/wasm`, it is compiled while it downloads (`WebAssembly.compileStreaming`); with any other content type it is downloaded first and then compiled.

`computeOptimize: true` runs Binaryen's `wasm-opt -Os --strip-debug` on the linked module before its export list is checked, and the manifest records the optimizer's version. `true` finds `wasm-opt` on the `PATH`; a string is the path of the executable. It is off by default, and a build that asks for it without having it fails. `@joinbud/vite` and `@joinbud/bun` both take the option; the Vite development server does not run it. The build passes Binaryen the WebAssembly features Rust's baseline uses (bulk memory, non-trapping float conversion, sign extension, mutable globals). Tested with Binaryen 134 where it is installed.

`joinbud analyze` prints the manifest of the last build under **Compute**. To link every exported function of one or more crates into a single module without a bundler, for [`provideCompute`](/docs/api/compute/provideCompute) or a test, run `joinbud compute build <crate>... [--out <file>]`. See the [CLI page](cli/compute.md).

### With Bun

`@joinbud/bun` takes the same `compute` and `computeOptimize` options. Its `build()` does the same two passes and writes the same manifest. Used as a plain plugin in `Bun.build`, it also links only the functions the bundle calls: it bundles once in memory first, and the build fails if the final bundle calls a different set. A plain plugin writes no compute manifest. Under Bun's development server (`bun index.html`) it behaves like the Vite one: one module per crate with every exported function, rebuilt when a Rust file is saved and replaced in the page without a reload. A build error is printed in the terminal and the previous version keeps running.

### With another build tool

The steps both plugins run are exported from `@joinbud/compiler`. Read the contract and write the declarations:

::example compute-custom-build#discover

Serve the bindings and note each binding's signature:

::example compute-custom-build#bindings

After bundling, find what survived:

::example compute-custom-build#live

Then link one module for exactly that set and serve the bindings with a loader for it. `computeEntry` returns the entry crate as `{ source, manifest }`, and `buildComputeEntry` writes and compiles it; its last argument takes `optimize` and, for a native executable, `triple`:

::example compute-custom-build#link

### Code that keeps a function alive

A function is linked when code that survives bundling calls it. With `transforms: true` the compiler helps the bundler in two cases:

- **A service nothing uses.** Creating a token, a service or a `computed` runs nothing, so the bundler may drop one that no retained code refers to, together with the bindings only its factory called.
- **A member nothing asks for.** When a service is private to its module, is only ever passed to `inject`, and every instance is only asked for named members (`inject(Invoices).total`, a local used the same way, or a destructuring), the members nobody asks for are blanked. A getter, a spread, a computed key, `this`, or an instance that is passed on keeps the whole service.

`joinbud/compiler-report.json` lists each decision with its reason.

## Errors

A failed call rejects with a `ComputeError`. Recognise one with `isComputeError(error)` and branch on `code`:

| Code                  | Meaning                                                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `INPUT_INVALID`       | An argument has the wrong type, is out of range or is longer than its limit. Nothing was called                                       |
| `DOMAIN_ERROR`        | The Rust function returned `Err`. A `String` error is the message                                                                     |
| `MODULE_TRAP`         | The Rust function panicked. The next call starts a fresh instance                                                                     |
| `CANCELLED`           | The call was cancelled, or a newer module replaced it in development                                                                  |
| `TIMEOUT`             | The call exceeded `timeoutMs` and was stopped                                                                                         |
| `TRANSPORT_ERROR`     | The module could not be loaded, or a reply could not be read                                                                          |
| `BACKEND_UNAVAILABLE` | No module is available, it does not have this function, 256 background calls are already waiting, or the native process keeps exiting |

::example compute-errors#invalid

## Background work

A plain call runs on the thread that makes it. For anything long, pass `{ background: true }` to run it in a shared worker so the page stays responsive:

```ts
const controller = new AbortController();
const result = await spin(2_000_000, {
  background: true,
  signal: controller.signal,
  timeoutMs: 5_000,
});
```

Background calls run one at a time, in order. Cancelling does different things depending on where the call is:

- **Waiting in the queue:** it never starts.
- **Running in the worker:** the worker is stopped, which really interrupts the work. The next call starts a new worker.
- **Running on the calling thread:** it cannot be interrupted. It finishes and its result is dropped.

Running WebAssembly can only be stopped from another thread. So a call that carries a `signal` or a `timeoutMs` and does not set `background` runs in the worker too, where both work. Pass `background: false` to keep such a call on the calling thread; a cancelled call then finishes and its result is dropped, and `timeoutMs` is ignored. If no worker can be started, a call moved there by default runs on the calling thread instead. `computeResource` passes your `background` setting, so its runs follow the same rule.

::demo tools-compute-thread Simulated: choose the options of a call and see whether it runs in the worker or on the calling thread. A signal or a timeoutMs moves it to the worker unless you pass background: false. On the calling thread a timeoutMs is ignored, and cancelling only drops the result.

Arguments are copied, so a `Uint8Array` you pass is still yours afterwards.

## As a resource

`computeResource` gives a compute call the [resource](resources/resource.md) lifecycle: status, the last value, recomputation when its parameters change, and cancellation of superseded runs.

::example compute-resource#server

The server's result can be sent to the browser so it is not computed twice. Values are encoded so that a `bigint`, bytes, typed arrays and `NaN` survive JSON:

::example compute-resource#browser

## On the server

A server build runs the same functions in WebAssembly with no extra setup, under Node and Bun, including a Bun single-file executable.

For work that should run outside the server's own process, `@joinbud/compute/process` runs a native executable built from a process entry and talks to it over its standard input and output. If the process exits, the call it was running is rejected with `MODULE_TRAP` and the next call starts a new one, within a restart limit:

::example compute-server#process

`computeProcess: true` in the Vite plugin builds that executable for each server environment, with the same functions as the server's module, and writes it to `joinbud/compute-server` in the output directory (`.exe` on Windows). `true` builds it for the machine that runs the build. `computeProcess: { target: 'x86_64-unknown-linux-gnu' }` builds it for that Rust target instead, which needs the target (`rustup target add`) and a linker for it installed; the manifest records the target. Tested with the build machine's own target and, on Apple silicon, with `x86_64-apple-darwin`.

## In the editor

The Joinbud language server reports, in a Rust file, why a function marked `#[export]` cannot be exported. In a TypeScript file it reports when the generated bindings are older than the Rust source and when an imported name is not exported, and go to definition on a binding opens the Rust function. Rust diagnostics describe the saved file. The VS Code and Zed extensions both send Rust files to it. Everything else about Rust stays with rust-analyzer.

## Pitfalls

- **Passing a `number` where Rust takes `i64` or `u64`.** Those are `bigint` in TypeScript. The call rejects with `INPUT_INVALID` and names the field.
- **Expecting a long call to keep the page responsive.** Without `background: true` it blocks the thread, promise or not.
- **Keeping state in Rust.** A `static` in your crate does keep data between calls, and that saves copying it in each time: with a million numbers kept inside the module, a mean takes about the same time as in TypeScript. But the data lives in one instance. The calling thread and the worker each have their own, and a panic, a hot replacement or a new worker starts empty. Keep the source of truth in TypeScript and be ready to store it again.
- **Reading an error message to decide what to do.** Use `code`.
- **Printing from Rust in a native process.** Standard output carries the replies. A `println!` stops the process and the call rejects with `MODULE_TRAP`; log with `eprintln!`.
- **Names JavaScript reserves.** A function or parameter called `delete` or `options`, two names that become the same in camel case, and anything under `#[cfg]` are reported by the build and not exported.
- **Moving small functions to Rust for speed.** See the table at the top.

## API reference

- [`call`](/docs/api/compute/call), [`provideCompute`](/docs/api/compute/provideCompute), [`ComputeError`](/docs/api/compute/ComputeError), [`isComputeError`](/docs/api/compute/isComputeError), [`ComputeCallOptions`](/docs/api/compute/ComputeCallOptions)
- [`computeResource`](/docs/api/compute/resource/computeResource), [`encodeComputeValue`](/docs/api/compute/resource/encodeComputeValue), [`decodeComputeValue`](/docs/api/compute/resource/decodeComputeValue)
- [`provideComputeProcess`](/docs/api/compute/process/provideComputeProcess), [`createComputeProcess`](/docs/api/compute/process/createComputeProcess)
- [`computeBindings`](/docs/api/compiler/computeBindings), [`computeSignature`](/docs/api/compiler/computeSignature), [`liveComputeExports`](/docs/api/compiler/liveComputeExports), [`buildComputeEntry`](/docs/api/compiler/buildComputeEntry), [`compileComputeEntry`](/docs/api/compiler/compileComputeEntry), [`writeComputeContract`](/docs/api/compiler/writeComputeContract)
