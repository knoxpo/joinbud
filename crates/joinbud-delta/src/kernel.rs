//! Signals, cached derived values, batches and subscriptions: a port of the
//! `@joinbud/delta` kernel.
//!
//! A write marks the subscriptions that may be affected; reads pull and check versions, so a
//! derived value recomputes only when something it read has a new value. Differences from the
//! JavaScript kernel, by design for a first port:
//!
//! - No auto-tracking effects: observe with [`Signal::subscribe`] or [`Computed::subscribe`] and
//!   drop the [`Subscription`] to stop, or use [`Scope::watch`](crate::scope::Scope::watch).
//! - A computed that panics propagates the panic. (JavaScript caches the error and retries.)
//! - Validation recurses once per level of derived values; very deep chains (tens of
//!   thousands of levels) can exhaust the native stack. JavaScript walks iteratively.
use crate::collections::Subscription;
use std::cell::{Cell, RefCell};
use std::rc::{Rc, Weak};

// One concrete node type for every kind, so walking the graph needs no dynamic dispatch;
// only a computation's own function and a subscriber's delivery sit behind a closure.
struct Node {
    version: Cell<u64>,
    deps: RefCell<Vec<(Rc<Node>, u64)>>,
    subs: RefCell<Vec<Weak<Node>>>,
    // Write number when last validated. A node no write has reached since is up to date.
    checked: Cell<u64>,
    // Write number of the last mark that visited this node.
    marked: Cell<u64>,
    running: Cell<bool>,
    initialized: Cell<bool>,
    kind: Kind,
}

enum Kind {
    Source,
    /// Runs the computation, stores its result, returns whether it changed.
    Computed(Box<dyn Fn() -> bool>),
    Listener(Listener),
}

struct Listener {
    queued: Cell<bool>,
    alive: Cell<bool>,
    /// Checks the target's value and calls back if it changed. Taken out while it runs.
    deliver: RefCell<Option<Box<dyn FnMut()>>>,
}

impl Node {
    fn new(kind: Kind) -> Rc<Self> {
        Rc::new(Self {
            version: Cell::new(0),
            deps: RefCell::new(Vec::new()),
            subs: RefCell::new(Vec::new()),
            checked: Cell::new(0),
            marked: Cell::new(0),
            running: Cell::new(false),
            initialized: Cell::new(false),
            kind,
        })
    }
}

/// A running computation and how far through its previous reads this run has got.
type Frame = (Rc<Node>, usize);

struct Runtime {
    // The running computation and how many of its dependency links this run has confirmed;
    // `None` inside `untracked` and inside subscriber callbacks.
    frames: RefCell<Vec<Option<Frame>>>,
    writes: Cell<u64>,
    depth: Cell<u32>,
    deriving: Cell<u32>,
    flushing: Cell<bool>,
    pending: RefCell<Vec<Rc<Node>>>,
    // Kept between writes so marking allocates nothing.
    stack: RefCell<Vec<Rc<Node>>>,
}

// A `const` initialiser: no lazy-initialisation check on every access.
thread_local! {
    static RUNTIME: Runtime = const {
        Runtime {
            frames: RefCell::new(Vec::new()),
            writes: Cell::new(0),
            depth: Cell::new(0),
            deriving: Cell::new(0),
            flushing: Cell::new(false),
            pending: RefCell::new(Vec::new()),
            stack: RefCell::new(Vec::new()),
        }
    };
}

fn with<R>(work: impl FnOnce(&Runtime) -> R) -> R {
    RUNTIME.with(work)
}

/// Restores runtime state when a computation or flush ends, by return or by panic.
struct Restore<F: FnMut()>(F);
impl<F: FnMut()> Drop for Restore<F> {
    fn drop(&mut self) {
        (self.0)();
    }
}

// Record that the running computation read `node`. Links from the previous run are reused in
// place when the reads come in the same order, as the JavaScript kernel does, so a steady
// graph allocates and re-registers nothing.
fn track(rt: &Runtime, node: &Rc<Node>) {
    let mut frames = rt.frames.borrow_mut();
    let Some(Some((reader, cursor))) = frames.last_mut() else {
        return;
    };
    let mut deps = reader.deps.borrow_mut();
    let version = node.version.get();
    if *cursor > 0 && Rc::ptr_eq(&deps[*cursor - 1].0, node) {
        deps[*cursor - 1].1 = version;
        return;
    }
    if let Some(link) = deps.get_mut(*cursor)
        && Rc::ptr_eq(&link.0, node)
    {
        link.1 = version;
    } else {
        deps.insert(*cursor, (node.clone(), version));
        let mut subs = node.subs.borrow_mut();
        if !subs
            .iter()
            .any(|sub| std::ptr::eq(sub.as_ptr(), Rc::as_ptr(reader)))
        {
            subs.push(Rc::downgrade(reader));
        }
    }
    *cursor += 1;
}

fn refresh(rt: &Runtime, node: &Rc<Node>) {
    if !matches!(node.kind, Kind::Computed(_)) {
        return;
    }
    assert!(
        !node.running.get(),
        "reactive cycle: a computed read itself"
    );
    if node.initialized.get() {
        // Every write marks what it can reach, so an unmarked node needs no check at all.
        if node.marked.get() <= node.checked.get() {
            return;
        }
        // Holding this borrow is safe: refreshing a dependency changes that node's lists and
        // its dependencies' subscriber lists, never this node's own, and a cycle panics first.
        let changed = node.deps.borrow().iter().any(|(dep, version)| {
            refresh(rt, dep);
            dep.version.get() != *version
        });
        if !changed {
            node.checked.set(rt.writes.get());
            return;
        }
    }
    recompute(rt, node);
}

fn recompute(rt: &Runtime, node: &Rc<Node>) {
    let Kind::Computed(run) = &node.kind else {
        return;
    };
    node.running.set(true);
    rt.frames.borrow_mut().push(Some((node.clone(), 0)));
    rt.deriving.set(rt.deriving.get() + 1);
    let changed = {
        let _restore = Restore(|| {
            node.running.set(false);
            rt.deriving.set(rt.deriving.get() - 1);
        });
        run()
    };
    let cursor = match rt.frames.borrow_mut().pop() {
        Some(Some((_, cursor))) => cursor,
        _ => 0,
    };
    // Links past the cursor were not read this run: unsubscribe from them, unless the same
    // node is still linked earlier in the list.
    if node.deps.borrow().len() > cursor {
        let stale: Vec<(Rc<Node>, u64)> = node.deps.borrow_mut().drain(cursor..).collect();
        let deps = node.deps.borrow();
        for (dep, _) in stale {
            if !deps.iter().any(|(kept, _)| Rc::ptr_eq(kept, &dep)) {
                dep.subs
                    .borrow_mut()
                    .retain(|sub| !std::ptr::eq(sub.as_ptr(), Rc::as_ptr(node)));
            }
        }
    }
    if changed || !node.initialized.get() {
        node.version.set(node.version.get() + 1);
    }
    node.initialized.set(true);
    node.checked.set(rt.writes.get());
}

fn written(rt: &Runtime, node: &Rc<Node>) {
    node.version.set(node.version.get() + 1);
    rt.writes.set(rt.writes.get() + 1);
    mark(rt, node, rt.writes.get());
    if rt.depth.get() == 0 {
        flush(rt);
    }
}

// Queue every subscription that can reach `source`, visiting each node once per write.
fn mark(rt: &Runtime, source: &Rc<Node>, write: u64) {
    if source.subs.borrow().is_empty() {
        return;
    }
    // Taken, not borrowed: marking never re-enters, but a panic must not leave it borrowed.
    let mut stack = std::mem::take(&mut *rt.stack.borrow_mut());
    stack.push(source.clone());
    while let Some(node) = stack.pop() {
        if node.marked.replace(write) == write {
            continue;
        }
        let mut subs = node.subs.borrow_mut();
        subs.retain(|sub| sub.strong_count() > 0);
        for sub in subs.iter().filter_map(Weak::upgrade) {
            match &sub.kind {
                Kind::Listener(listener) => {
                    if listener.alive.get() && !listener.queued.replace(true) {
                        rt.pending.borrow_mut().push(sub.clone());
                    }
                }
                _ => stack.push(sub),
            }
        }
    }
    *rt.stack.borrow_mut() = stack;
}

fn flush(rt: &Runtime) {
    if rt.flushing.replace(true) {
        return;
    }
    let _restore = Restore(|| rt.flushing.set(false));
    for _ in 0..1000 {
        let pending = std::mem::take(&mut *rt.pending.borrow_mut());
        if pending.is_empty() {
            return;
        }
        for node in pending {
            let Kind::Listener(listener) = &node.kind else {
                continue;
            };
            listener.queued.set(false);
            if !listener.alive.get() {
                continue;
            }
            let Some(mut deliver) = listener.deliver.borrow_mut().take() else {
                continue;
            };
            deliver();
            if listener.alive.get() {
                *listener.deliver.borrow_mut() = Some(deliver);
            }
        }
    }
    rt.pending.borrow_mut().clear();
    panic!("reactive notification loop exceeded 1000 rounds");
}

fn subscribe<T: Clone + PartialEq + 'static>(
    target: Rc<Node>,
    read: impl Fn() -> T + 'static,
    callback: impl Fn(&T) + 'static,
) -> Subscription {
    let mut last = read();
    let mut seen = target.version.get();
    let source = target.clone();
    let deliver = move || {
        with(|rt| refresh(rt, &source));
        let version = source.version.get();
        if version == seen {
            return;
        }
        seen = version;
        let value = read();
        // A -> B -> A inside one batch is two versions and no visible change.
        if last == value {
            return;
        }
        last = value;
        with(|rt| rt.frames.borrow_mut().push(None));
        let _restore = Restore(|| {
            with(|rt| rt.frames.borrow_mut().pop());
        });
        callback(&last);
    };
    let node = Node::new(Kind::Listener(Listener {
        queued: Cell::new(false),
        alive: Cell::new(true),
        deliver: RefCell::new(Some(Box::new(deliver))),
    }));
    target.subs.borrow_mut().push(Rc::downgrade(&node));
    Subscription {
        stop: Some(Box::new(move || {
            if let Kind::Listener(listener) = &node.kind {
                listener.alive.set(false);
                listener.deliver.borrow_mut().take();
            }
            target
                .subs
                .borrow_mut()
                .retain(|sub| !std::ptr::eq(sub.as_ptr(), Rc::as_ptr(&node)));
        })),
    }
}

/// A writable value. Reading it inside a [`Computed`] records a dependency.
pub struct Signal<T> {
    node: Rc<Node>,
    value: Rc<RefCell<T>>,
}

impl<T> Clone for Signal<T> {
    fn clone(&self) -> Self {
        Self {
            node: self.node.clone(),
            value: self.value.clone(),
        }
    }
}

impl<T: Clone + PartialEq + 'static> Signal<T> {
    /// A new signal holding `value`.
    pub fn new(value: T) -> Self {
        Self {
            node: Node::new(Kind::Source),
            value: Rc::new(RefCell::new(value)),
        }
    }
    /// The value; a dependency of the running computation.
    pub fn get(&self) -> T {
        with(|rt| track(rt, &self.node));
        self.peek()
    }
    /// The value, without recording a dependency.
    pub fn peek(&self) -> T {
        self.value.borrow().clone()
    }
    /// Replace the value. An equal value changes nothing.
    ///
    /// # Panics
    /// Inside a computed: a computation must not write.
    pub fn set(&self, value: T) {
        with(|rt| {
            assert!(
                rt.deriving.get() == 0,
                "a reactive computation cannot write a signal"
            );
            if *self.value.borrow() == value {
                return;
            }
            *self.value.borrow_mut() = value;
            written(rt, &self.node);
        });
    }
    /// Replace the value with a function of the current one.
    pub fn update(&self, updater: impl FnOnce(&T) -> T) {
        let next = updater(&self.value.borrow());
        self.set(next);
    }
    /// Be told each new value, after the outermost [`batch`].
    pub fn subscribe(&self, listener: impl Fn(&T) + 'static) -> Subscription {
        let value = self.value.clone();
        subscribe(self.node.clone(), move || value.borrow().clone(), listener)
    }
}

/// A cached value derived from signals and other computeds, recomputed only when something
/// it read has changed.
pub struct Computed<T> {
    node: Rc<Node>,
    value: Rc<RefCell<Option<T>>>,
}

impl<T> Clone for Computed<T> {
    fn clone(&self) -> Self {
        Self {
            node: self.node.clone(),
            value: self.value.clone(),
        }
    }
}

impl<T: Clone + PartialEq + 'static> Computed<T> {
    /// A derived value. `compute` must be pure: read signals, write nothing.
    pub fn new(compute: impl Fn() -> T + 'static) -> Self {
        let value: Rc<RefCell<Option<T>>> = Rc::new(RefCell::new(None));
        let slot = value.clone();
        let run = move || {
            let next = compute();
            let mut current = slot.borrow_mut();
            if current.as_ref() == Some(&next) {
                return false;
            }
            *current = Some(next);
            true
        };
        Self {
            node: Node::new(Kind::Computed(Box::new(run))),
            value,
        }
    }
    /// The value; a dependency of the running computation.
    pub fn get(&self) -> T {
        with(|rt| {
            refresh(rt, &self.node);
            track(rt, &self.node);
        });
        self.current()
    }
    /// The value, without recording a dependency.
    pub fn peek(&self) -> T {
        with(|rt| refresh(rt, &self.node));
        self.current()
    }
    fn current(&self) -> T {
        self.value
            .borrow()
            .clone()
            .expect("a refreshed computed has a value")
    }
    /// Be told each new value, after the outermost [`batch`].
    pub fn subscribe(&self, listener: impl Fn(&T) + 'static) -> Subscription {
        with(|rt| refresh(rt, &self.node));
        let value = self.value.clone();
        subscribe(
            self.node.clone(),
            move || value.borrow().clone().expect("refreshed"),
            listener,
        )
    }
}

/// Apply writes now and tell subscribers once, after the outermost batch.
pub fn batch<R>(change: impl FnOnce() -> R) -> R {
    with(|rt| rt.depth.set(rt.depth.get() + 1));
    let result = {
        let _restore = Restore(|| with(|rt| rt.depth.set(rt.depth.get() - 1)));
        change()
    };
    with(|rt| {
        if rt.depth.get() == 0 {
            flush(rt);
        }
    });
    result
}

/// Run `read` without recording dependencies in the surrounding computation.
pub fn untracked<R>(read: impl FnOnce() -> R) -> R {
    with(|rt| rt.frames.borrow_mut().push(None));
    let _restore = Restore(|| {
        with(|rt| rt.frames.borrow_mut().pop());
    });
    read()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[test]
    fn computed_is_lazy_cached_and_glitch_free() {
        let a = Signal::new(1);
        let runs = Rc::new(Cell::new(0));
        let counted = runs.clone();
        let left = {
            let a = a.clone();
            Computed::new(move || a.get() + 1)
        };
        let right = {
            let a = a.clone();
            Computed::new(move || a.get() * 10)
        };
        let joined = {
            let (left, right) = (left.clone(), right.clone());
            Computed::new(move || {
                counted.set(counted.get() + 1);
                format!("{}:{}", left.get(), right.get())
            })
        };
        assert_eq!(runs.get(), 0);
        let seen = Rc::new(RefCell::new(Vec::new()));
        let sink = seen.clone();
        let _sub = joined.subscribe(move |value| sink.borrow_mut().push(value.clone()));
        assert_eq!(runs.get(), 1);
        a.set(2);
        assert_eq!(*seen.borrow(), vec!["3:20".to_string()]);
        assert_eq!(runs.get(), 2);
        batch(|| {
            a.set(5);
            a.set(2);
        });
        assert_eq!(seen.borrow().len(), 1);
        a.set(3);
        assert_eq!(seen.borrow().last().map(String::as_str), Some("4:30"));
    }

    #[test]
    #[should_panic(expected = "cannot write a signal")]
    fn computed_cannot_write() {
        let a = Signal::new(0);
        let target = a.clone();
        Computed::new(move || {
            target.set(1);
            0
        })
        .get();
        drop(a);
    }

    #[test]
    fn untracked_reads_are_not_dependencies_and_dropping_stops_a_subscription() {
        let a = Signal::new(1);
        let b = Signal::new(1);
        let sum = {
            let (a, b) = (a.clone(), b.clone());
            Computed::new(move || a.get() + untracked(|| b.get()))
        };
        let seen = Rc::new(RefCell::new(Vec::new()));
        let sink = seen.clone();
        let subscription = sum.subscribe(move |value| sink.borrow_mut().push(*value));
        b.set(5);
        assert!(seen.borrow().is_empty());
        a.set(2);
        assert_eq!(*seen.borrow(), vec![7]);
        drop(subscription);
        a.set(3);
        assert_eq!(*seen.borrow(), vec![7]);
        assert_eq!(sum.get(), 8);
    }
}
