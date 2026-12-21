//! The JavaScript Delta benchmarks' main workloads on the Rust port, for comparison.
//!
//!   cargo run --release -p joinbud-delta --example bench
//!
//! Same data, same seeded updates, same reads as `benchmarks/delta/aggregate.ts` and
//! `benchmarks/signals-compare.ts` ("deep: chain 50"). Prints medians of 7 runs after 3.
use joinbud_delta::collections::Collection;
use joinbud_delta::{Computed, Signal};
use std::hint::black_box;
use std::time::Instant;

#[derive(Clone, PartialEq)]
struct Item {
    id: u32,
    department: u32,
    quantity: i64,
    price: i64,
}

// mulberry32, as in packages/delta/src/testing.ts.
fn random(seed: u32) -> impl FnMut(u32) -> u32 {
    let mut state = seed;
    move |bound| {
        state = state.wrapping_add(0x6d2b_79f5);
        let mut t = state;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        (t ^ (t >> 14)) % bound
    }
}

fn rows(count: u32) -> Vec<Item> {
    let mut rnd = random(count);
    (0..count)
        .map(|id| Item {
            id,
            department: id % 50,
            quantity: 1 + i64::from(rnd(20)),
            price: 100 + i64::from(rnd(100_000)),
        })
        .collect()
}

fn median(mut runs: Vec<f64>) -> f64 {
    runs.sort_by(f64::total_cmp);
    runs[runs.len() / 2]
}

fn measure(name: &str, unit: &str, mut run: impl FnMut() -> f64) {
    let samples: Vec<f64> = (0..10).map(|_| run()).skip(3).collect();
    println!("{name:<52} {:>10.3} {unit}", median(samples));
}

const SIZE: u32 = 100_000;
const STEPS: u32 = 2_000;
fn amount(item: &Item) -> i64 {
    item.quantity * item.price
}

fn main() {
    measure(
        "2,000 single-row updates + read total, 100k rows",
        "ms",
        || {
            let items =
                Collection::with_rows(|item: &Item| item.id, rows(SIZE)).expect("unique keys");
            let total = items.sum(amount);
            let mut rnd = random(1);
            let start = Instant::now();
            for _ in 0..STEPS {
                let id = rnd(SIZE);
                let quantity = 1 + i64::from(rnd(20));
                items
                    .patch(&id, |item| item.quantity = quantity)
                    .expect("present");
                black_box(total.value());
            }
            start.elapsed().as_secs_f64() * 1e3
        },
    );
    measure("cold build of sum, 100k rows", "ms", || {
        let items = Collection::with_rows(|item: &Item| item.id, rows(SIZE)).expect("unique keys");
        let start = Instant::now();
        let total = items.sum(amount);
        black_box(total.value());
        start.elapsed().as_secs_f64() * 1e3
    });
    measure(
        "patch + filter -> groupBy -> sum, per update",
        "µs",
        || {
            let items =
                Collection::with_rows(|item: &Item| item.id, rows(SIZE)).expect("unique keys");
            let groups = items
                .filter(|item| item.quantity > 2)
                .group_by(|item| item.department)
                .sum(amount);
            let mut rnd = random(1);
            let start = Instant::now();
            for _ in 0..1_000 {
                let id = rnd(SIZE);
                let quantity = i64::from(rnd(20));
                items
                    .patch(&id, |item| item.quantity = quantity)
                    .expect("present");
                black_box(groups.get(&7));
            }
            start.elapsed().as_secs_f64() * 1e6 / 1_000.0
        },
    );
    measure("sorted: patch + read top 10, per update", "µs", || {
        let items = Collection::with_rows(|item: &Item| item.id, rows(SIZE)).expect("unique keys");
        let top = items.sort_by(|a, b| amount(b).cmp(&amount(a))).limit(10, 0);
        let mut rnd = random(1);
        let start = Instant::now();
        for _ in 0..1_000 {
            let id = rnd(SIZE);
            let quantity = 1 + i64::from(rnd(20));
            items
                .patch(&id, |item| item.quantity = quantity)
                .expect("present");
            black_box(top.snapshot());
        }
        start.elapsed().as_secs_f64() * 1e6 / 1_000.0
    });
    measure(
        "kernel: chain of 50 computeds, subscribed, per write",
        "ns",
        || {
            let head = Signal::new(0i64);
            let mut tail = {
                let head = head.clone();
                Computed::new(move || head.get() + 1)
            };
            for _ in 1..50 {
                let previous = tail.clone();
                tail = Computed::new(move || previous.get() + 1);
            }
            let seen = std::rc::Rc::new(std::cell::Cell::new(0));
            let sink = seen.clone();
            let _subscription = tail.subscribe(move |value| sink.set(*value));
            let start = Instant::now();
            for step in 1..=20_000 {
                head.set(step);
            }
            assert_eq!(seen.get(), 20_050);
            start.elapsed().as_secs_f64() * 1e9 / 20_000.0
        },
    );
}
