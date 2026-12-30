//! Keyed collections and incremental operators: a port of `collections/core.ts`,
//! `ordered.ts` and `join.ts` from `@joinbud/delta`.
//!
//! A source [`Collection`] holds rows by key. Operators ([`View::filter`], [`View::sum`],
//! [`View::join`] and the rest) return further views that are maintained one changed row at
//! a time. Differences from the JavaScript engine, by design for a first port:
//!
//! - Views are built when created and maintained while they exist; a dropped view stops.
//!   (JavaScript builds on first read and releases unobserved views.)
//! - Selectors cannot fail; a panic propagates. (JavaScript keeps a failed view recoverable.)
//! - Exact sums are kept in `i128`, so they never need a rebuild; a total outside `i64` reads
//!   as `None`, where JavaScript gives `NaN` outside the safe-integer range.
//! - Subscribers receive each change as it happens; there is no per-batch net change set.
use crate::rows::Rows;
use std::cell::{Cell, RefCell};
use std::cmp::Ordering;
use std::collections::{BTreeSet, HashMap};
use std::fmt::Debug;
use std::hash::Hash;
use std::rc::{Rc, Weak};

/// What a key must support: hashing, a total order (sort ties are broken by key), cloning.
pub trait Key: Clone + Eq + Hash + Ord + Debug + 'static {}
impl<K: Clone + Eq + Hash + Ord + Debug + 'static> Key for K {}

/// What a row must support. Use `Rc<YourRow>` for large rows: clones are then cheap.
pub trait Row: Clone + PartialEq + 'static {}
impl<T: Clone + PartialEq + 'static> Row for T {}

/// One row-level mutation.
#[derive(Clone, Debug, PartialEq)]
pub enum Change<K, T> {
    /// A key appeared.
    Insert {
        /// The key.
        key: K,
        /// The new row.
        current: T,
    },
    /// A present key's row changed.
    Update {
        /// The key.
        key: K,
        /// The row before.
        previous: T,
        /// The row after.
        current: T,
    },
    /// A key left.
    Remove {
        /// The key.
        key: K,
        /// The row before.
        previous: T,
    },
}

impl<K, T> Change<K, T> {
    /// The key the change is about.
    pub fn key(&self) -> &K {
        match self {
            Change::Insert { key, .. }
            | Change::Update { key, .. }
            | Change::Remove { key, .. } => key,
        }
    }
}

/// Why a write was refused. Nothing is changed when an error is returned.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Error {
    /// `insert`, or two rows in one `replace_all`, with a key that is already present.
    DuplicateKey(String),
    /// `replace` or `patch` of a key that is not present.
    MissingKey(String),
    /// `replace` or `patch` that would change the row's key.
    KeyChanged(String),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::DuplicateKey(key) => write!(f, "duplicate key {key}"),
            Error::MissingKey(key) => write!(f, "no row with key {key}"),
            Error::KeyChanged(key) => write!(f, "row key does not match {key}; keys are immutable"),
        }
    }
}
impl std::error::Error for Error {}

type Sink<K, T> = Rc<dyn Fn(&Change<K, T>)>;
type Compare<T> = dyn Fn(&T, &T) -> Ordering;

struct Table<K, T> {
    rows: RefCell<Rows<K, T>>,
    // Keys in output order for an ordered view (`sort_by`, `limit`); `None` means insertion order.
    order: RefCell<Option<Vec<K>>>,
    sinks: RefCell<Vec<(u64, Sink<K, T>)>>,
    next_sink: Cell<u64>,
    revision: Cell<u64>,
    // Upstream views this one reads, kept alive while it exists.
    _upstreams: RefCell<Vec<Rc<dyn std::any::Any>>>,
}

impl<K: Key, T: Row> Table<K, T> {
    fn new() -> Rc<Self> {
        Rc::new(Self {
            rows: RefCell::new(Rows::default()),
            order: RefCell::new(None),
            sinks: RefCell::new(Vec::new()),
            next_sink: Cell::new(0),
            revision: Cell::new(0),
            _upstreams: RefCell::new(Vec::new()),
        })
    }

    fn emit(&self, change: Change<K, T>) {
        self.revision.set(self.revision.get() + 1);
        // Copy the list first: a sink may subscribe or unsubscribe.
        let sinks: Vec<Sink<K, T>> = self
            .sinks
            .borrow()
            .iter()
            .map(|(_, sink)| sink.clone())
            .collect();
        for sink in sinks {
            sink(&change);
        }
    }

    /// Insert or replace; an equal row is not a change.
    fn put(&self, key: K, current: T) {
        let change = {
            let mut rows = self.rows.borrow_mut();
            match rows.get(&key) {
                Some(previous) if *previous == current => return,
                Some(_) => {
                    let previous = rows
                        .set(key.clone(), current.clone())
                        .expect("row was present");
                    Change::Update {
                        key,
                        previous,
                        current,
                    }
                }
                None => {
                    rows.set(key.clone(), current.clone());
                    Change::Insert { key, current }
                }
            }
        };
        self.emit(change);
    }

    fn drop_key(&self, key: &K) -> bool {
        let previous = self.rows.borrow_mut().remove(key);
        match previous {
            Some(previous) => {
                self.emit(Change::Remove {
                    key: key.clone(),
                    previous,
                });
                true
            }
            None => false,
        }
    }

    /// Become exactly `next`, in its order, by the smallest set of row changes.
    fn reconcile(&self, next: Vec<(K, T)>) {
        let wanted: HashMap<&K, ()> = next.iter().map(|(key, _)| (key, ())).collect();
        let gone: Vec<K> = self
            .rows
            .borrow()
            .keys()
            .filter(|key| !wanted.contains_key(key))
            .cloned()
            .collect();
        for key in gone {
            self.drop_key(&key);
        }
        for (key, row) in &next {
            self.put(key.clone(), row.clone());
        }
        let mut rows = self.rows.borrow_mut();
        let mut ordered = Rows::default();
        for (key, row) in next {
            ordered.set(key, row);
        }
        *rows = ordered;
    }

    fn listen(&self, sink: Sink<K, T>) -> u64 {
        let id = self.next_sink.get();
        self.next_sink.set(id + 1);
        self.sinks.borrow_mut().push((id, sink));
        id
    }
}

/// Let an operator's table receive an upstream's changes without keeping the operator alive:
/// dropping the view stops its maintenance.
fn feed<K: Key, T: Row, D: 'static>(
    upstream: &Rc<Table<K, T>>,
    target: &Rc<D>,
    apply: impl Fn(&D, &Change<K, T>) + 'static,
) {
    let weak: Weak<D> = Rc::downgrade(target);
    let up = Rc::downgrade(upstream);
    let id = Rc::new(Cell::new(None::<u64>));
    let own = id.clone();
    let sink_id = upstream.listen(Rc::new(move |change: &Change<K, T>| match weak.upgrade() {
        Some(target) => apply(&target, change),
        None => {
            // The view is gone: stop being told.
            if let (Some(up), Some(sink)) = (up.upgrade(), own.get()) {
                up.sinks.borrow_mut().retain(|(at, _)| *at != sink);
            }
        }
    }));
    id.set(Some(sink_id));
}

/// A read-only live keyed view.
pub struct View<K: Key, T: Row> {
    table: Rc<Table<K, T>>,
}

impl<K: Key, T: Row> Clone for View<K, T> {
    fn clone(&self) -> Self {
        Self {
            table: self.table.clone(),
        }
    }
}

/// Stops a subscription when dropped.
pub struct Subscription {
    pub(crate) stop: Option<Box<dyn FnOnce()>>,
}
impl Subscription {
    /// A subscription that runs `stop` once, when dropped.
    pub fn new(stop: impl FnOnce() + 'static) -> Self {
        Self {
            stop: Some(Box::new(stop)),
        }
    }
}
impl Drop for Subscription {
    fn drop(&mut self) {
        if let Some(stop) = self.stop.take() {
            stop();
        }
    }
}

impl<K: Key, T: Row> View<K, T> {
    fn derived(table: Rc<Table<K, T>>, upstreams: Vec<Rc<dyn std::any::Any>>) -> Self {
        *table._upstreams.borrow_mut() = upstreams;
        Self { table }
    }

    fn keep(&self) -> Rc<dyn std::any::Any> {
        self.table.clone()
    }

    /// The row under `key`.
    pub fn get(&self, key: &K) -> Option<T> {
        self.table.rows.borrow().get(key).cloned()
    }

    /// Number of rows.
    pub fn len(&self) -> usize {
        self.table.rows.borrow().len()
    }

    /// Whether there are no rows.
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Changes emitted so far. Local to this view.
    pub fn revision(&self) -> u64 {
        self.table.revision.get()
    }

    /// Keys in order: sorted for an ordered view, insertion order otherwise.
    pub fn keys(&self) -> Vec<K> {
        if let Some(order) = self.table.order.borrow().as_ref() {
            return order.clone();
        }
        self.table.rows.borrow().keys().cloned().collect()
    }

    /// Rows in order: sorted for an ordered view, insertion order otherwise.
    pub fn snapshot(&self) -> Vec<T> {
        let rows = self.table.rows.borrow();
        match self.table.order.borrow().as_ref() {
            Some(order) => order
                .iter()
                .map(|key| rows.get(key).expect("ordered key present").clone())
                .collect(),
            None => rows.iter().map(|(_, row)| row.clone()).collect(),
        }
    }

    /// Be told about every later change, as it happens, until the subscription is dropped.
    pub fn subscribe(&self, listener: impl Fn(&Change<K, T>) + 'static) -> Subscription {
        let id = self.table.listen(Rc::new(listener));
        let table = Rc::downgrade(&self.table);
        Subscription {
            stop: Some(Box::new(move || {
                if let Some(table) = table.upgrade() {
                    table.sinks.borrow_mut().retain(|(at, _)| *at != id);
                }
            })),
        }
    }

    /// Rows that satisfy `predicate`, in the order they entered this view.
    pub fn filter(&self, predicate: impl Fn(&T) -> bool + 'static) -> View<K, T> {
        let table = Table::new();
        for (key, row) in self.table.rows.borrow().iter() {
            if predicate(row) {
                table.rows.borrow_mut().set(key.clone(), row.clone());
            }
        }
        feed(
            &self.table,
            &table,
            move |table: &Table<K, T>, change| match change {
                Change::Insert { key, current } | Change::Update { key, current, .. }
                    if predicate(current) =>
                {
                    table.put(key.clone(), current.clone())
                }
                _ => {
                    table.drop_key(change.key());
                }
            },
        );
        View::derived(table, vec![self.keep()])
    }

    /// One projected row per row, under the same key.
    pub fn map<U: Row>(&self, project: impl Fn(&T) -> U + 'static) -> View<K, U> {
        let table = Table::new();
        for (key, row) in self.table.rows.borrow().iter() {
            table.rows.borrow_mut().set(key.clone(), project(row));
        }
        feed(
            &self.table,
            &table,
            move |table: &Table<K, U>, change| match change {
                Change::Insert { key, current } | Change::Update { key, current, .. } => {
                    table.put(key.clone(), project(current))
                }
                Change::Remove { key, .. } => {
                    table.drop_key(key);
                }
            },
        );
        View::derived(table, vec![self.keep()])
    }

    /// Group rows by a key; then `sum`, `sum_f64` or `count` per group.
    pub fn group_by<G: Key>(&self, group: impl Fn(&T) -> G + 'static) -> Grouped<K, T, G> {
        Grouped {
            source: self.clone(),
            group: Rc::new(group),
        }
    }

    /// Exact total of `contribution` over every row.
    pub fn sum(&self, contribution: impl Fn(&T) -> i64 + 'static) -> Total {
        let add = move |row: &T| i128::from(contribution(row));
        Total {
            state: running(self, add, None),
        }
    }

    /// Floating-point total, re-added from every row each 65,536 changes to bound rounding
    /// drift.
    pub fn sum_f64(&self, contribution: impl Fn(&T) -> f64 + 'static) -> TotalF64 {
        TotalF64 {
            state: running(self, contribution, Some(0xffff)),
        }
    }

    /// Number of rows per distinct selected value.
    pub fn distinct<G: Key>(&self, selector: impl Fn(&T) -> G + 'static) -> View<G, Group<G>> {
        self.group_by(selector).count()
    }

    /// Smallest selected value, `None` when empty. Removing the only smallest row rescans.
    pub fn min<V: Clone + Ord + 'static>(
        &self,
        selector: impl Fn(&T) -> V + 'static,
    ) -> Extreme<V> {
        Extreme::build(self, Rc::new(selector), Ordering::Less)
    }

    /// Largest selected value, `None` when empty.
    pub fn max<V: Clone + Ord + 'static>(
        &self,
        selector: impl Fn(&T) -> V + 'static,
    ) -> Extreme<V> {
        Extreme::build(self, Rc::new(selector), Ordering::Greater)
    }

    /// The same rows in `compare` order, ties broken by key.
    pub fn sort_by(&self, compare: impl Fn(&T, &T) -> Ordering + 'static) -> View<K, T> {
        let compare: Rc<Compare<T>> = Rc::new(compare);
        let table = Table::new();
        let mut entries: Vec<(K, T)> = self
            .table
            .rows
            .borrow()
            .iter()
            .map(|(key, row)| (key.clone(), row.clone()))
            .collect();
        entries.sort_by(|a, b| compare(&a.1, &b.1).then_with(|| a.0.cmp(&b.0)));
        *table.order.borrow_mut() = Some(entries.iter().map(|(key, _)| key.clone()).collect());
        for (key, row) in entries {
            table.rows.borrow_mut().set(key, row);
        }
        feed(&self.table, &table, move |table: &Table<K, T>, change| {
            // First position whose row sorts at or after (row, key).
            let locate = |row: &T, key: &K| {
                let rows = table.rows.borrow();
                let order = table.order.borrow();
                let order = order.as_ref().expect("sorted view has an order");
                order.partition_point(|other| {
                    let other_row = rows.get(other).expect("ordered key present");
                    compare(other_row, row).then_with(|| other.cmp(key)) == Ordering::Less
                })
            };
            let key = change.key();
            if let Change::Update {
                previous, current, ..
            } = change
                && compare(previous, current) == Ordering::Equal
            {
                table.put(key.clone(), current.clone());
                return;
            }
            if let Change::Update { previous, .. } | Change::Remove { previous, .. } = change {
                let at = locate(previous, key);
                table.order.borrow_mut().as_mut().expect("order").remove(at);
                if matches!(change, Change::Remove { .. }) {
                    table.drop_key(key);
                    return;
                }
            }
            let current = match change {
                Change::Insert { current, .. } | Change::Update { current, .. } => current,
                Change::Remove { .. } => unreachable!(),
            };
            // Place it among the other rows, which still hold the values they were sorted by.
            let at = locate(current, key);
            table
                .order
                .borrow_mut()
                .as_mut()
                .expect("order")
                .insert(at, key.clone());
            table.put(key.clone(), current.clone());
        });
        View::derived(table, vec![self.keep()])
    }

    /// `count` rows of an ordered view starting at `offset`, in its order.
    ///
    /// # Panics
    /// When this view is not ordered: call [`View::sort_by`] first.
    pub fn limit(&self, count: usize, offset: usize) -> View<K, T> {
        assert!(
            self.table.order.borrow().is_some(),
            "limit needs an ordered view: call sort_by first"
        );
        let window = {
            let upstream = Rc::downgrade(&self.table);
            move || -> Vec<(K, T)> {
                let upstream = upstream.upgrade().expect("a view keeps its upstream alive");
                let rows = upstream.rows.borrow();
                let order = upstream.order.borrow();
                order
                    .as_ref()
                    .expect("ordered")
                    .iter()
                    .skip(offset)
                    .take(count)
                    .map(|key| {
                        (
                            key.clone(),
                            rows.get(key).expect("ordered key present").clone(),
                        )
                    })
                    .collect()
            }
        };
        let table = Table::new();
        let first = window();
        *table.order.borrow_mut() = Some(first.iter().map(|(key, _)| key.clone()).collect());
        for (key, row) in first {
            table.rows.borrow_mut().set(key, row);
        }
        // ponytail: rebuilds the window (O(count)) on every upstream change; a rank-aware index
        // would skip changes outside it.
        feed(&self.table, &table, move |table: &Table<K, T>, _| {
            let next = window();
            *table.order.borrow_mut() = Some(next.iter().map(|(key, _)| key.clone()).collect());
            table.reconcile(next);
        });
        View::derived(table, vec![self.keep()])
    }

    /// Inner equijoin: one row per pair with equal join values.
    pub fn join<RK: Key, R: Row, J: Clone + Eq + Hash + 'static>(
        &self,
        other: &View<RK, R>,
        on: impl Fn(&T) -> J + 'static,
        other_on: impl Fn(&R) -> J + 'static,
    ) -> View<JoinKey<K, RK>, Joined<T, R>> {
        join(self, other, Rc::new(on), Rc::new(other_on), false)
    }

    /// Left equijoin: as [`View::join`], plus one row with `right: None` for each row here
    /// without a match.
    pub fn left_join<RK: Key, R: Row, J: Clone + Eq + Hash + 'static>(
        &self,
        other: &View<RK, R>,
        on: impl Fn(&T) -> J + 'static,
        other_on: impl Fn(&R) -> J + 'static,
    ) -> View<JoinKey<K, RK>, Joined<T, R>> {
        join(self, other, Rc::new(on), Rc::new(other_on), true)
    }
}

/// A writable collection: keys are extracted from rows and never change.
pub struct Collection<K: Key, T: Row> {
    view: View<K, T>,
    key: Rc<dyn Fn(&T) -> K>,
}

impl<K: Key, T: Row> std::ops::Deref for Collection<K, T> {
    type Target = View<K, T>;
    fn deref(&self) -> &View<K, T> {
        &self.view
    }
}

fn label<K: Debug>(key: &K) -> String {
    format!("{key:?}")
}

impl<K: Key, T: Row> Collection<K, T> {
    /// An empty collection whose keys come from `key`.
    pub fn new(key: impl Fn(&T) -> K + 'static) -> Self {
        Self {
            view: View {
                table: Table::new(),
            },
            key: Rc::new(key),
        }
    }

    /// A collection holding `rows`; their keys must be unique.
    pub fn with_rows(
        key: impl Fn(&T) -> K + 'static,
        rows: impl IntoIterator<Item = T>,
    ) -> Result<Self, Error> {
        let collection = Self::new(key);
        {
            let mut table = collection.view.table.rows.borrow_mut();
            for row in rows {
                let key = (collection.key)(&row);
                if table.contains(&key) {
                    return Err(Error::DuplicateKey(label(&key)));
                }
                table.set(key, row);
            }
        }
        Ok(collection)
    }

    /// A read-only handle to this collection.
    pub fn view(&self) -> View<K, T> {
        self.view.clone()
    }

    /// Add a row; an existing key is an error.
    pub fn insert(&self, row: T) -> Result<(), Error> {
        let key = (self.key)(&row);
        if self.view.table.rows.borrow().contains(&key) {
            return Err(Error::DuplicateKey(label(&key)));
        }
        self.view.table.put(key, row);
        Ok(())
    }

    /// Add or replace a row.
    pub fn upsert(&self, row: T) {
        self.view.table.put((self.key)(&row), row);
    }

    /// Replace an existing row; its key must not change.
    pub fn replace(&self, key: &K, row: T) -> Result<(), Error> {
        if !self.view.table.rows.borrow().contains(key) {
            return Err(Error::MissingKey(label(key)));
        }
        if (self.key)(&row) != *key {
            return Err(Error::KeyChanged(label(key)));
        }
        self.view.table.put(key.clone(), row);
        Ok(())
    }

    /// Change an existing row with `edit`, applied to a copy; its key must not change.
    pub fn patch(&self, key: &K, edit: impl FnOnce(&mut T)) -> Result<(), Error> {
        let mut row = self
            .view
            .get(key)
            .ok_or_else(|| Error::MissingKey(label(key)))?;
        edit(&mut row);
        if (self.key)(&row) != *key {
            return Err(Error::KeyChanged(label(key)));
        }
        self.view.table.put(key.clone(), row);
        Ok(())
    }

    /// Remove a row. Returns whether it existed.
    pub fn remove(&self, key: &K) -> bool {
        self.view.table.drop_key(key)
    }

    /// Remove every row.
    pub fn clear(&self) {
        let keys: Vec<K> = self.view.table.rows.borrow().keys().cloned().collect();
        for key in keys {
            self.view.table.drop_key(&key);
        }
    }

    /// Become exactly `rows`, in their order. All keys are checked before any change.
    pub fn replace_all(&self, rows: impl IntoIterator<Item = T>) -> Result<(), Error> {
        let mut next: Vec<(K, T)> = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for row in rows {
            let key = (self.key)(&row);
            if !seen.insert(key.clone()) {
                return Err(Error::DuplicateKey(label(&key)));
            }
            next.push((key, row));
        }
        self.view.table.reconcile(next);
        Ok(())
    }
}

/// One group of a grouped aggregate.
#[derive(Clone, Debug, PartialEq)]
pub struct Group<G> {
    /// The group's key.
    pub key: G,
    /// Rows in the group.
    pub count: usize,
    /// Exact total of the contributions; 0 for `count()`.
    pub total: i128,
}

impl<G> Group<G> {
    /// The total, when it fits in an `i64`.
    pub fn value(&self) -> Option<i64> {
        i64::try_from(self.total).ok()
    }
}

/// One group of a floating-point aggregate.
#[derive(Clone, Debug, PartialEq)]
pub struct GroupF64<G> {
    /// The group's key.
    pub key: G,
    /// Rows in the group.
    pub count: usize,
    /// Running total.
    pub total: f64,
}

/// Rows grouped by a key, waiting for an aggregate.
pub struct Grouped<K: Key, T: Row, G> {
    source: View<K, T>,
    group: Rc<dyn Fn(&T) -> G>,
}

impl<K: Key, T: Row, G: Key> Grouped<K, T, G> {
    /// Row count and exact total per group.
    pub fn sum(&self, contribution: impl Fn(&T) -> i64 + 'static) -> View<G, Group<G>> {
        let add = Rc::new(move |row: &T| i128::from(contribution(row)));
        self.aggregate(
            add,
            |key, count, total| Group { key, count, total },
            |group| (group.count, group.total),
        )
    }

    /// Row count per group.
    pub fn count(&self) -> View<G, Group<G>> {
        self.aggregate(
            Rc::new(|_: &T| 0i128),
            |key, count, total| Group { key, count, total },
            |group| (group.count, group.total),
        )
    }

    /// Row count and floating-point total per group.
    pub fn sum_f64(&self, contribution: impl Fn(&T) -> f64 + 'static) -> View<G, GroupF64<G>> {
        let add = Rc::new(contribution);
        let source = self.source.clone();
        let group = self.group.clone();
        let rebuild_add = add.clone();
        // ponytail: plain addition, rebuilt from every row each 65,536 changes so drift stays
        // bounded; never bit-identical to a fresh sum.
        let view = self.aggregate(
            add,
            |key, count, total| GroupF64 { key, count, total },
            |g| (g.count, g.total),
        );
        let changes = Rc::new(Cell::new(0u32));
        let weak = Rc::downgrade(&view.table);
        let upstream = source.table.clone();
        feed(
            &upstream,
            &view.table,
            move |_: &Table<G, GroupF64<G>>, _| {
                changes.set(changes.get().wrapping_add(1));
                if changes.get() & 0xffff != 0 {
                    return;
                }
                if let Some(table) = weak.upgrade() {
                    table.reconcile(totals(
                        &source,
                        &*group,
                        &*rebuild_add,
                        |key, count, total| GroupF64 { key, count, total },
                    ));
                }
            },
        );
        view
    }

    fn aggregate<N, R>(
        &self,
        add: Rc<dyn Fn(&T) -> N>,
        make: fn(G, usize, N) -> R,
        read: fn(&R) -> (usize, N),
    ) -> View<G, R>
    where
        N: Copy
            + Default
            + std::ops::Add<Output = N>
            + std::ops::Sub<Output = N>
            + PartialEq
            + 'static,
        R: Row,
    {
        let table = Table::new();
        for (key, row) in totals(&self.source, &*self.group, &*add, make) {
            table.rows.borrow_mut().set(key, row);
        }
        let group = self.group.clone();
        feed(
            &self.source.table,
            &table,
            move |table: &Table<G, R>, change| {
                let shift = |key: G, count: isize, delta: N| {
                    let previous = table.rows.borrow().get(&key).map(read);
                    let (had, total) = previous.unwrap_or((0, N::default()));
                    let next = (had as isize + count) as usize;
                    if next == 0 {
                        table.drop_key(&key);
                    } else if count != 0 || delta != N::default() {
                        table.put(key.clone(), make(key, next, total + delta));
                    }
                };
                match change {
                    Change::Insert { current, .. } => shift(group(current), 1, add(current)),
                    Change::Remove { previous, .. } => {
                        shift(group(previous), -1, N::default() - add(previous))
                    }
                    Change::Update {
                        previous, current, ..
                    } => {
                        let (from, to) = (group(previous), group(current));
                        let (before, after) = (add(previous), add(current));
                        if from == to {
                            shift(to, 0, after - before);
                        } else {
                            shift(from, -1, N::default() - before);
                            shift(to, 1, after);
                        }
                    }
                }
            },
        );
        View::derived(table, vec![self.source.keep()])
    }
}

fn totals<K: Key, T: Row, G: Key, N, R>(
    source: &View<K, T>,
    group: &dyn Fn(&T) -> G,
    add: &dyn Fn(&T) -> N,
    make: fn(G, usize, N) -> R,
) -> Vec<(G, R)>
where
    N: Copy + Default + std::ops::Add<Output = N>,
{
    let mut sums: Rows<G, (usize, N)> = Rows::default();
    for (_, row) in source.table.rows.borrow().iter() {
        let key = group(row);
        let (count, total) = sums.get(&key).copied().unwrap_or((0, N::default()));
        sums.set(key, (count + 1, total + add(row)));
    }
    sums.iter()
        .map(|(key, (count, total))| (key.clone(), make(key.clone(), *count, *total)))
        .collect()
}

/// A running count and total over every row of a view: no grouping, no hashing.
struct Running<N> {
    count: Cell<usize>,
    total: Cell<N>,
}

fn running<K: Key, T: Row, N>(
    source: &View<K, T>,
    add: impl Fn(&T) -> N + 'static,
    rebase: Option<u32>,
) -> Rc<Running<N>>
where
    N: Copy + Default + std::ops::Add<Output = N> + std::ops::Sub<Output = N> + 'static,
{
    let rows = Rc::downgrade(&source.table);
    let full = move |add: &dyn Fn(&T) -> N| -> (usize, N) {
        let Some(table) = rows.upgrade() else {
            return (0, N::default());
        };
        let rows = table.rows.borrow();
        rows.iter()
            .fold((0, N::default()), |(count, total), (_, row)| {
                (count + 1, total + add(row))
            })
    };
    let (count, total) = full(&add);
    let state = Rc::new(Running {
        count: Cell::new(count),
        total: Cell::new(total),
    });
    let changes = Cell::new(0u32);
    feed(&source.table, &state, move |state: &Running<N>, change| {
        let (count, total) = (state.count.get(), state.total.get());
        let (count, total) = match change {
            Change::Insert { current, .. } => (count + 1, total + add(current)),
            Change::Remove { previous, .. } => (count - 1, total - add(previous)),
            Change::Update {
                previous, current, ..
            } => (count, total - add(previous) + add(current)),
        };
        state.count.set(count);
        state.total.set(total);
        // ponytail: a floating-point total is re-added from every row each `rebase` changes,
        // so rounding drift stays bounded; never bit-identical to a fresh sum.
        if let Some(mask) = rebase {
            changes.set(changes.get().wrapping_add(1));
            if changes.get() & mask == 0 {
                let (count, total) = full(&add);
                state.count.set(count);
                state.total.set(total);
            }
        }
    });
    state
}

/// An exact total over a view, maintained per changed row.
pub struct Total {
    state: Rc<Running<i128>>,
}
impl Total {
    /// The total, or `None` when it does not fit in an `i64`. 0 when empty.
    pub fn value(&self) -> Option<i64> {
        i64::try_from(self.state.total.get()).ok()
    }
    /// Rows counted.
    pub fn count(&self) -> usize {
        self.state.count.get()
    }
}

/// A floating-point total over a view.
pub struct TotalF64 {
    state: Rc<Running<f64>>,
}
impl TotalF64 {
    /// The total; 0 when empty.
    pub fn value(&self) -> f64 {
        self.state.total.get()
    }
}

struct ExtremeState<V> {
    best: Option<(V, usize)>,
}

/// The smallest or largest selected value of a view, maintained per changed row.
pub struct Extreme<V> {
    state: Rc<RefCell<ExtremeState<V>>>,
    _upstream: Rc<dyn std::any::Any>,
}

impl<V: Clone + Ord + 'static> Extreme<V> {
    fn build<K: Key, T: Row>(
        source: &View<K, T>,
        selector: Rc<dyn Fn(&T) -> V>,
        side: Ordering,
    ) -> Self {
        let scan = {
            let source = Rc::downgrade(&source.table);
            let selector = selector.clone();
            move || -> Option<(V, usize)> {
                let source = source.upgrade()?;
                let rows = source.rows.borrow();
                let mut best: Option<(V, usize)> = None;
                for (_, row) in rows.iter() {
                    let value = selector(row);
                    best = match best {
                        None => Some((value, 1)),
                        Some((current, count)) => match value.cmp(&current) {
                            Ordering::Equal => Some((current, count + 1)),
                            order if order == side => Some((value, 1)),
                            _ => Some((current, count)),
                        },
                    };
                }
                best
            }
        };
        let state = Rc::new(RefCell::new(ExtremeState { best: scan() }));
        feed(
            &source.table,
            &state,
            move |state: &RefCell<ExtremeState<V>>, change| {
                let leaving = match change {
                    Change::Update { previous, .. } | Change::Remove { previous, .. } => {
                        Some(selector(previous))
                    }
                    Change::Insert { .. } => None,
                };
                let arriving = match change {
                    Change::Insert { current, .. } | Change::Update { current, .. } => {
                        Some(selector(current))
                    }
                    Change::Remove { .. } => None,
                };
                let mut state = state.borrow_mut();
                let Some((mut value, mut count)) = state.best.clone() else {
                    // Empty before: the upstream now holds only what just arrived.
                    state.best = scan();
                    return;
                };
                if let Some(left) = leaving
                    && left == value
                {
                    count -= 1;
                    if count == 0 {
                        // ponytail: the last row holding the extreme left; rescan every row.
                        state.best = scan();
                        return;
                    }
                }
                if let Some(new) = arriving {
                    match new.cmp(&value) {
                        Ordering::Equal => count += 1,
                        order if order == side => {
                            value = new;
                            count = 1;
                        }
                        _ => {}
                    }
                }
                state.best = Some((value, count));
            },
        );
        Self {
            state,
            _upstream: source.keep(),
        }
    }

    /// The extreme value, `None` when the view is empty.
    pub fn value(&self) -> Option<V> {
        self.state
            .borrow()
            .best
            .as_ref()
            .map(|(value, _)| value.clone())
    }
}

/// Identity of a joined row: both row keys, or the left key alone for a left-join placeholder.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct JoinKey<L, R> {
    /// Key of the left row.
    pub left: L,
    /// Key of the matching right row; `None` for an unmatched left row of a left join.
    pub right: Option<R>,
}

/// One joined pair.
#[derive(Clone, Debug, PartialEq)]
pub struct Joined<L, R> {
    /// The left row.
    pub left: L,
    /// The right row; `None` for an unmatched left row of a left join.
    pub right: Option<R>,
}

struct JoinState<J, LK, RK> {
    left_by: HashMap<J, BTreeSet<LK>>,
    right_by: HashMap<J, BTreeSet<RK>>,
}

type JoinTable<K, RK, T, R> = Table<JoinKey<K, RK>, Joined<T, R>>;

fn join<K: Key, T: Row, RK: Key, R: Row, J: Clone + Eq + Hash + 'static>(
    left: &View<K, T>,
    right: &View<RK, R>,
    left_on: Rc<dyn Fn(&T) -> J>,
    right_on: Rc<dyn Fn(&R) -> J>,
    outer: bool,
) -> View<JoinKey<K, RK>, Joined<T, R>> {
    let state = Rc::new(RefCell::new(JoinState::<J, K, RK> {
        left_by: HashMap::new(),
        right_by: HashMap::new(),
    }));
    let table: Rc<JoinTable<K, RK, T, R>> = Table::new();
    {
        let mut index = state.borrow_mut();
        for (key, row) in right.table.rows.borrow().iter() {
            index
                .right_by
                .entry(right_on(row))
                .or_default()
                .insert(key.clone());
        }
        let right_rows = right.table.rows.borrow();
        let mut rows = table.rows.borrow_mut();
        for (key, row) in left.table.rows.borrow().iter() {
            let on = left_on(row);
            index
                .left_by
                .entry(on.clone())
                .or_default()
                .insert(key.clone());
            match index.right_by.get(&on) {
                Some(matches) => {
                    for other in matches {
                        let right_row = right_rows.get(other).cloned();
                        rows.set(
                            JoinKey {
                                left: key.clone(),
                                right: Some(other.clone()),
                            },
                            Joined {
                                left: row.clone(),
                                right: right_row,
                            },
                        );
                    }
                }
                None if outer => {
                    rows.set(
                        JoinKey {
                            left: key.clone(),
                            right: None,
                        },
                        Joined {
                            left: row.clone(),
                            right: None,
                        },
                    );
                }
                None => {}
            }
        }
    }
    let pair = |left: &K, right: Option<&RK>| JoinKey {
        left: left.clone(),
        right: right.cloned(),
    };

    // Changes on the left side.
    {
        let state = state.clone();
        let right_rows = Rc::downgrade(&right.table);
        feed(
            &left.table,
            &table,
            move |table: &JoinTable<K, RK, T, R>, change| {
                let key = change.key();
                let before = match change {
                    Change::Update { previous, .. } | Change::Remove { previous, .. } => {
                        Some(left_on(previous))
                    }
                    Change::Insert { .. } => None,
                };
                let after = match change {
                    Change::Insert { current, .. } | Change::Update { current, .. } => {
                        Some((left_on(current), current))
                    }
                    Change::Remove { .. } => None,
                };
                if let Some(before) = &before
                    && after.as_ref().is_none_or(|(on, _)| on != before)
                {
                    let matches = {
                        let mut index = state.borrow_mut();
                        if let Some(keys) = index.left_by.get_mut(before) {
                            keys.remove(key);
                            if keys.is_empty() {
                                index.left_by.remove(before);
                            }
                        }
                        index.right_by.get(before).cloned()
                    };
                    match matches {
                        Some(matches) => {
                            for other in &matches {
                                table.drop_key(&pair(key, Some(other)));
                            }
                        }
                        None if outer => {
                            table.drop_key(&pair(key, None));
                        }
                        None => {}
                    }
                }
                let Some((on, row)) = after else { return };
                let matches = {
                    let mut index = state.borrow_mut();
                    index
                        .left_by
                        .entry(on.clone())
                        .or_default()
                        .insert(key.clone());
                    index.right_by.get(&on).cloned()
                };
                let Some(right_rows) = right_rows.upgrade() else {
                    return;
                };
                match matches {
                    Some(matches) => {
                        for other in &matches {
                            let right_row = right_rows.rows.borrow().get(other).cloned();
                            table.put(
                                pair(key, Some(other)),
                                Joined {
                                    left: row.clone(),
                                    right: right_row,
                                },
                            );
                        }
                    }
                    None if outer => table.put(
                        pair(key, None),
                        Joined {
                            left: row.clone(),
                            right: None,
                        },
                    ),
                    None => {}
                }
            },
        );
    }
    // Changes on the right side.
    {
        let state = state.clone();
        let left_rows = Rc::downgrade(&left.table);
        feed(
            &right.table,
            &table,
            move |table: &JoinTable<K, RK, T, R>, change| {
                let key = change.key();
                let Some(left_rows) = left_rows.upgrade() else {
                    return;
                };
                let before = match change {
                    Change::Update { previous, .. } | Change::Remove { previous, .. } => {
                        Some(right_on(previous))
                    }
                    Change::Insert { .. } => None,
                };
                let after = match change {
                    Change::Insert { current, .. } | Change::Update { current, .. } => {
                        Some((right_on(current), current))
                    }
                    Change::Remove { .. } => None,
                };
                if let Some(before) = &before
                    && after.as_ref().is_none_or(|(on, _)| on != before)
                {
                    let (lefts, emptied) = {
                        let mut index = state.borrow_mut();
                        if let Some(keys) = index.right_by.get_mut(before) {
                            keys.remove(key);
                            if keys.is_empty() {
                                index.right_by.remove(before);
                            }
                        }
                        (
                            index.left_by.get(before).cloned(),
                            !index.right_by.contains_key(before),
                        )
                    };
                    for left_key in lefts.iter().flatten() {
                        table.drop_key(&pair(left_key, Some(key)));
                        if outer && emptied {
                            let left_row = left_rows.rows.borrow().get(left_key).cloned();
                            if let Some(left_row) = left_row {
                                table.put(
                                    pair(left_key, None),
                                    Joined {
                                        left: left_row,
                                        right: None,
                                    },
                                );
                            }
                        }
                    }
                }
                let Some((on, row)) = after else { return };
                let (first, lefts) = {
                    let mut index = state.borrow_mut();
                    let first = !index.right_by.contains_key(&on);
                    index
                        .right_by
                        .entry(on.clone())
                        .or_default()
                        .insert(key.clone());
                    (first, index.left_by.get(&on).cloned())
                };
                for left_key in lefts.iter().flatten() {
                    if outer && first {
                        table.drop_key(&pair(left_key, None));
                    }
                    let left_row = left_rows.rows.borrow().get(left_key).cloned();
                    if let Some(left_row) = left_row {
                        table.put(
                            pair(left_key, Some(key)),
                            Joined {
                                left: left_row,
                                right: Some(row.clone()),
                            },
                        );
                    }
                }
            },
        );
    }
    // The index lives as long as the view.
    View::derived(table, vec![left.keep(), right.keep(), state])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Clone, Debug, PartialEq)]
    struct Line {
        id: &'static str,
        quantity: i64,
    }
    fn line(id: &'static str, quantity: i64) -> Line {
        Line { id, quantity }
    }

    #[test]
    fn writes_validate_and_a_bad_batch_changes_nothing() {
        let lines = Collection::with_rows(|l: &Line| l.id, [line("a", 1), line("b", 2)]).unwrap();
        assert_eq!(
            lines.insert(line("a", 9)),
            Err(Error::DuplicateKey("\"a\"".into()))
        );
        assert_eq!(
            lines.patch(&"z", |l| l.quantity = 1),
            Err(Error::MissingKey("\"z\"".into()))
        );
        assert_eq!(
            lines.patch(&"a", |l| l.id = "c"),
            Err(Error::KeyChanged("\"a\"".into()))
        );
        assert!(lines.replace_all([line("x", 1), line("x", 2)]).is_err());
        assert_eq!(lines.keys(), vec!["a", "b"]);
        lines.replace_all([line("b", 5), line("c", 1)]).unwrap();
        assert_eq!(lines.snapshot(), vec![line("b", 5), line("c", 1)]);
        assert!(Collection::with_rows(|l: &Line| l.id, [line("a", 1), line("a", 2)]).is_err());
    }

    #[test]
    fn a_dropped_view_stops_and_subscriptions_end_on_drop() {
        let lines = Collection::new(|l: &Line| l.id);
        let calls = Rc::new(Cell::new(0));
        let counted = calls.clone();
        let big = lines.filter(move |l| {
            counted.set(counted.get() + 1);
            l.quantity > 1
        });
        let seen = Rc::new(RefCell::new(Vec::new()));
        let sink = seen.clone();
        let subscription =
            big.subscribe(move |change| sink.borrow_mut().push(change.key().to_string()));
        lines.insert(line("a", 2)).unwrap();
        lines.insert(line("b", 1)).unwrap();
        assert_eq!(*seen.borrow(), vec!["a".to_string()]);
        drop(subscription);
        lines.insert(line("c", 3)).unwrap();
        assert_eq!(seen.borrow().len(), 1);
        drop(big);
        let before = calls.get();
        lines.insert(line("d", 3)).unwrap();
        assert_eq!(
            calls.get(),
            before,
            "a dropped view is no longer maintained"
        );
    }

    #[test]
    fn exact_totals_survive_intermediate_overflow() {
        let lines = Collection::new(|l: &Line| l.id);
        let total = lines.sum(|l| l.quantity);
        lines.insert(line("a", i64::MAX)).unwrap();
        lines.insert(line("b", 1)).unwrap();
        assert_eq!(total.value(), None);
        lines.insert(line("c", -1)).unwrap();
        assert_eq!(total.value(), Some(i64::MAX));
        assert_eq!(total.count(), 3);
        let float = lines.sum_f64(|l| l.quantity as f64 * 0.5);
        lines.clear();
        assert_eq!((total.value(), float.value()), (Some(0), 0.0));
    }
}
