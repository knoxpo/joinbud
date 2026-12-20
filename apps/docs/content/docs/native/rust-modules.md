# Rust in native apps

A native app calls Rust through [Rust compute](../compute.md) crates, the same crates a web app uses. You write a Rust library, list it in `package.json`, and import its functions from TypeScript with generated types. The build compiles every listed crate into one executable, `compute-server`, that runs beside the worker for as long as the window is open.

## Write a crate

A compute crate is an ordinary Rust library that depends on `joinbud-compute`. Mark the functions TypeScript may call with `#[export]`:

```toml
# crates/pricing/Cargo.toml
[package]
name = "pricing"
version = "0.1.0"
edition = "2024"

[dependencies]
joinbud-compute = { git = "https://github.com/knoxpo/joinbud", tag = "v0.3.0" }
```

```rust
// crates/pricing/src/lib.rs
use joinbud_compute::export;

/// Order total in cents: the quantity times the unit price.
#[export]
pub fn subtotal(quantity: u32, unit_price_cents: u32) -> Result<u32, String> {
    quantity
        .checked_mul(unit_price_cents)
        .ok_or_else(|| "overflow".to_owned())
}
```

The crate's package name is its module name. Which Rust types cross the boundary, and how structs, enums, lists and errors look in TypeScript, is the same as on the web; see [Write the Rust side](../compute.md#write-the-rust-side). If the crate sits inside another Cargo workspace that does not list it, add an empty `[workspace]` table to its `Cargo.toml`.

## List it

```json
{
  "joinbud": {
    "target": "native",
    "entry": "src/App.tsx",
    "compute": ["crates/pricing"]
  }
}
```

Each entry is a crate directory relative to the project. Two crates may not have the same package name.

## Call it

```tsx
import { useEffect, useState } from 'react';
import { subtotal } from 'virtual:joinbud/compute/pricing';

export function OrderTotal({
  quantity,
  unitPriceCents,
}: {
  quantity: number;
  unitPriceCents: number;
}) {
  const [cents, setCents] = useState<number>();
  useEffect(() => {
    let alive = true;
    subtotal(quantity, unitPriceCents).then((value) => alive && setCents(value));
    return () => {
      alive = false;
    };
  }, [quantity, unitPriceCents]);
  return <strong>{cents === undefined ? 'Calculating…' : cents / 100}</strong>;
}
```

Every binding returns a promise. The call goes to another process, so render a placeholder until it settles; React renders again when the state changes. A Rust error rejects with a `ComputeError` whose code is `DOMAIN_ERROR` and whose message is the error value. The `Sync` forms in the generated module do not work in a native app: they need the module in the worker's own thread.

Analysis writes the module's TypeScript declarations to `.joinbud/compute/<crate>.d.ts`. Add them to `tsconfig.json`:

```json
{ "include": ["src", ".joinbud/compute/*.d.ts"] }
```

## Build it

`joinbud build` (or `joinbud-native build <entry>`) does the work in this order:

1. Analysis reads each listed crate's `#[export]` functions with the JoinBud compiler. Nothing is compiled yet. An annotated item that cannot be bound prints the reason.
2. The bundler resolves `virtual:joinbud/compute/<crate>` to generated bindings that encode arguments, send them to `compute-server` and decode the reply.
3. The build generates one entry crate that links every listed crate, compiles it with `cargo build --release` and copies the executable into the build generation. It needs `cargo` on the `PATH`. The cargo target directory is `.joinbud/native/compute-target`, shared between builds; `JOINBUD_NATIVE_COMPUTE_TARGET_DIR` moves it.

`joinbud dev` rebuilds when a `.rs` file or `Cargo.toml` in a listed crate changes, and restarts the window.

## What the build outputs

```text
.joinbud/native/build-<id>/
  compute-server        every exported function, one call at a time over standard input and output
  worker.cjs            starts compute-server on the first call and talks to it
  manifest.json         rust.compute: server, crates, exports, sha256, toolchain, lockSha256
```

`compute-server.exe` on Windows. The worker starts it on the first call and keeps it running. If it exits, the call that was running is rejected with `MODULE_TRAP` and the next call starts it again; after five crashes within a minute, calls are refused with `BACKEND_UNAVAILABLE`. It stops when the window closes. Write logs with `eprintln!`: standard output carries replies, and anything else written there stops the process.

## The experimental TypeScript path

`--native-module <file.ts>` (or `"nativeModule"` in `package.json`) still compiles one tiny TypeScript function to Rust. It accepts one exported function of whole-number parameters made of `+` and `*`, checks each argument is a whole number from 0 to 1,000,000, and starts a process for every call. It is experimental and kept for compatibility; use a compute crate for new code. A selected module that the app does not import is `NATIVE_UNUSED_MODULE`, and anything outside the subset is a `NATIVE_RUST` diagnostic at the offending position.

## When to leave Rust out

Without compute crates every line runs in the worker, which is the right default. A call costs about 11 µs on top of the work, so move a calculation to Rust when it is CPU-bound, needs exact 64-bit integers, or already exists in Rust. The [measurements](../compute.md#when-it-helps-and-when-it-does-not) on the compute page apply: the native process column is what a native app pays.
