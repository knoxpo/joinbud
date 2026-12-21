//! JoinBud Delta for Rust: a port of `@joinbud/delta`.
//!
//! - [`collections`]: keyed collections whose filters, maps, sums, groups, extremes, sorted
//!   windows and joins are maintained one changed row at a time.
//! - [`kernel`]: signals, cached derived values, batches and subscriptions.
//!
//! Both are single-threaded (`Rc`, `RefCell`), like the JavaScript engine they port, and both
//! are checked against the conformance logs that the JavaScript tests write
//! (`packages/delta/conformance`).
#![deny(missing_docs)]

pub mod collections;
pub mod kernel;
mod rows;

pub use collections::{
    Change, Collection, Error, Group, GroupF64, JoinKey, Joined, Subscription, View,
};
pub use kernel::{Computed, Signal, batch, untracked};
