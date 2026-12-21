//! Runs the 50-chain kernel workload for a few seconds, for a sampling profiler.
use joinbud_delta::{Computed, Signal};
fn main() {
    let head = Signal::new(0i64);
    let mut tail = {
        let head = head.clone();
        Computed::new(move || head.get() + 1)
    };
    for _ in 1..50 {
        let previous = tail.clone();
        tail = Computed::new(move || previous.get() + 1);
    }
    let _subscription = tail.subscribe(|_| {});
    for step in 1..=4_000_000 {
        head.set(step);
    }
}
