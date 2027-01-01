//! JoinBud Delta for Rust: a port of `@joinbud/delta`.
//!
//! - [`collections`]: keyed collections whose filters, maps, sums, groups, extremes, sorted
//!   windows and joins are maintained one changed row at a time.
//! - [`kernel`]: signals, cached derived values, batches and subscriptions.
//! - [`scope`]: work that starts and stops together, and listeners for host events.
//!
//! All are single-threaded (`Rc`, `RefCell`), like the JavaScript engine they port. Collections
//! and the kernel are checked against the conformance logs that the JavaScript tests write
//! (`packages/delta/conformance`).
#![deny(missing_docs)]

pub mod collections;
pub mod kernel;
mod rows;
pub mod scope;

pub use collections::{
    Change, Collection, Error, Group, GroupF64, JoinKey, Joined, Subscription, View,
};
pub use kernel::{Computed, Signal, batch, untracked};
pub use scope::{HostEvents, Scope};
