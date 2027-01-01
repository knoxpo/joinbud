# joinbud-delta

JoinBud Delta for Rust: a port of [`@joinbud/delta`](../../packages/delta). Not published.

```rust
use joinbud_delta::{Collection, Computed, Signal};

#[derive(Clone, PartialEq)]
struct Line { id: String, quantity: i64, price: i64 }

let lines = Collection::new(|line: &Line| line.id.clone());
let subtotal = lines.sum(|line| line.quantity * line.price); // maintained per changed line
lines.insert(Line { id: "A".into(), quantity: 2, price: 5000 })?;
lines.patch(&"A".to_string(), |line| line.quantity = 3)?;
assert_eq!(subtotal.value(), Some(15000));

let discount = Signal::new(500i64);
let net = { let discount = discount.clone(); Computed::new(move || discount.get()) };
```

- `collections`: `Collection` with `insert`, `upsert`, `replace`, `patch`, `remove`, `clear`, `replace_all`; views with `filter`, `map`, `sum`, `sum_f64`, `group_by(..).sum/count/sum_f64`, `distinct`, `min`, `max`, `sort_by`, `limit`, `join`, `left_join`, `subscribe`.
- `kernel`: `Signal`, `Computed`, `batch`, `untracked`, and `subscribe` on both.
- `scope`: `Scope` with `activate`, `deactivate`, `on_activate`, `watch` and `host_listener`; `HostEvents`, a source the application feeds from its host (GPUI, winit) with `emit`.
- No dependencies. Single-threaded (`Rc`, `RefCell`), like the JavaScript engine.

It is checked against the same conformance logs the JavaScript tests write (`packages/delta/conformance`): `cargo test -p joinbud-delta`. Differences from the JavaScript package are listed in [ADR-34](../../docs/decisions/ADR-34-delta-rust-port.md).

Benchmark: `cargo run --release -p joinbud-delta --example bench`.

Licensed under either of MIT or Apache-2.0 at your option.
