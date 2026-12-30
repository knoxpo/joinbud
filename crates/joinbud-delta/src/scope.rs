//! Scopes and host events: work that starts and stops together.
//!
//! Differences from the JavaScript scopes, by design:
//!
//! - A host's events are typed and arrive through a [`HostEvents`] that the application feeds,
//!   because Rust hosts have no global `window` and usually need a context to subscribe.
//! - Work starts at once on [`Scope::activate`]; there is no scheduler.
//! - There is no `dispose` or parent: dropping a scope disposes it, so a scope owned by another
//!   value ends with that value.
//! - No auto-tracking `effect`: [`Scope::watch`] names its source.
use crate::collections::Subscription;
use crate::kernel::Computed;
use std::cell::{Cell, RefCell};
use std::rc::Rc;

struct Listener<E> {
    alive: Cell<bool>,
    call: Box<dyn Fn(&E)>,
}

/// One kind of host event, such as a window's key presses. The application forwards the
/// host's event once with [`emit`](Self::emit); any number of listeners hear it.
///
/// With GPUI:
///
/// ```ignore
/// let keys = HostEvents::<gpui::KeystrokeEvent>::new();
/// let source = keys.clone();
/// cx.observe_keystrokes(move |event, _, _| source.emit(event)).detach();
/// scope.host_listener(&keys, |event| println!("{}", event.keystroke.key));
/// ```
pub struct HostEvents<E> {
    listeners: Rc<RefCell<Vec<Rc<Listener<E>>>>>,
}

impl<E> Clone for HostEvents<E> {
    fn clone(&self) -> Self {
        Self {
            listeners: self.listeners.clone(),
        }
    }
}

impl<E> Default for HostEvents<E> {
    fn default() -> Self {
        Self {
            listeners: Rc::default(),
        }
    }
}

impl<E: 'static> HostEvents<E> {
    /// A source without listeners.
    pub fn new() -> Self {
        Self::default()
    }
    /// Deliver `event` to the current listeners, in the order they were added. A listener added
    /// during delivery hears the next event; one stopped during delivery is skipped.
    pub fn emit(&self, event: &E) {
        // Copied: a listener may add or stop listeners.
        let listeners = self.listeners.borrow().clone();
        for listener in listeners {
            if listener.alive.get() {
                (listener.call)(event);
            }
        }
    }
    /// Listen until the subscription is dropped. [`Scope::host_listener`] does this for as long
    /// as a scope is active.
    pub fn subscribe(&self, handler: impl Fn(&E) + 'static) -> Subscription {
        let listener = Rc::new(Listener {
            alive: Cell::new(true),
            call: Box::new(handler),
        });
        self.listeners.borrow_mut().push(listener.clone());
        let listeners = Rc::downgrade(&self.listeners);
        Subscription::new(move || {
            listener.alive.set(false);
            if let Some(listeners) = listeners.upgrade() {
                listeners
                    .borrow_mut()
                    .retain(|other| !Rc::ptr_eq(other, &listener));
            }
        })
    }
}

struct Entry {
    start: Box<dyn Fn() -> Subscription>,
    running: RefCell<Option<Subscription>>,
}

/// Owns work for one feature, window or application. Created inactive; dropping it stops
/// everything, last started first.
#[derive(Default)]
pub struct Scope {
    active: Cell<bool>,
    entries: RefCell<Vec<Rc<Entry>>>,
}

impl Scope {
    /// An inactive scope.
    pub fn new() -> Self {
        Self::default()
    }
    /// Register work that starts on every activation, at once if the scope is active, and stops
    /// when the [`Subscription`] it returned is dropped. Wrap other cleanup in
    /// [`Subscription::new`].
    pub fn on_activate(&self, start: impl Fn() -> Subscription + 'static) {
        let entry = Rc::new(Entry {
            start: Box::new(start),
            running: RefCell::new(None),
        });
        self.entries.borrow_mut().push(entry.clone());
        self.start(&entry);
    }
    /// While active, call `callback` with each new value of `source`. The value at activation is
    /// not delivered. `callback` may write signals.
    pub fn watch<T: Clone + PartialEq + 'static>(
        &self,
        source: impl Fn() -> T + 'static,
        callback: impl Fn(&T) + 'static,
    ) {
        let source = Computed::new(source);
        let callback = Rc::new(callback);
        self.on_activate(move || {
            let callback = callback.clone();
            source.subscribe(move |value| callback(value))
        });
    }
    /// While active, call `handler` with each event of `events`.
    pub fn host_listener<E: 'static>(
        &self,
        events: &HostEvents<E>,
        handler: impl Fn(&E) + 'static,
    ) {
        let events = events.clone();
        let handler = Rc::new(handler);
        self.on_activate(move || {
            let handler = handler.clone();
            events.subscribe(move |event| handler(event))
        });
    }
    /// Start registered work. No effect while already active.
    pub fn activate(&self) {
        if self.active.replace(true) {
            return;
        }
        // Copied: starting work may register more.
        let entries = self.entries.borrow().clone();
        for entry in entries {
            self.start(&entry);
        }
    }
    /// Stop active work, last started first. A later activation starts it again.
    pub fn deactivate(&self) {
        self.active.set(false);
        let entries = self.entries.borrow().clone();
        for entry in entries.iter().rev() {
            // Taken before it is dropped: its cleanup may use this scope.
            let running = entry.running.borrow_mut().take();
            drop(running);
        }
    }
    fn start(&self, entry: &Entry) {
        if !self.active.get() || entry.running.borrow().is_some() {
            return;
        }
        let running = (entry.start)();
        // Its own start may have stopped the scope, in which case `running` ends here.
        if self.active.get() {
            let previous = entry.running.borrow_mut().replace(running);
            drop(previous);
        }
    }
}

impl Drop for Scope {
    fn drop(&mut self) {
        self.deactivate();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::kernel::Signal;

    fn log() -> (Rc<RefCell<Vec<i32>>>, impl Fn(i32) + Clone + 'static) {
        let seen = Rc::new(RefCell::new(Vec::new()));
        let sink = seen.clone();
        (seen, move |value| sink.borrow_mut().push(value))
    }

    #[test]
    fn host_listener_hears_events_while_its_scope_is_active() {
        let events = HostEvents::new();
        let (seen, push) = log();
        let scope = Scope::new();
        scope.host_listener(&events, move |event: &i32| push(*event));
        events.emit(&1);
        scope.activate();
        scope.activate();
        events.emit(&2);
        scope.deactivate();
        events.emit(&3);
        scope.activate();
        events.emit(&4);
        drop(scope);
        events.emit(&5);
        assert_eq!(*seen.borrow(), [2, 4]);
        assert!(events.listeners.borrow().is_empty());
    }

    #[test]
    fn listeners_may_change_during_delivery() {
        let events = HostEvents::new();
        let (seen, push) = log();
        let second = Rc::new(RefCell::new(None));
        let added = Rc::new(RefCell::new(None));
        let _first = events.subscribe({
            let (events, second, added, push) =
                (events.clone(), second.clone(), added.clone(), push.clone());
            move |event: &i32| {
                push(*event);
                let stopped = second.borrow_mut().take();
                drop(stopped);
                let push = push.clone();
                let next = events.subscribe(move |event| push(event * 100));
                let previous = added.borrow_mut().replace(next);
                drop(previous);
            }
        });
        *second.borrow_mut() = Some(events.subscribe({
            let push = push.clone();
            move |event| push(event * 10)
        }));
        events.emit(&1);
        assert_eq!(*seen.borrow(), [1]);
        assert_eq!(events.listeners.borrow().len(), 2);
    }

    #[test]
    fn watch_follows_its_source_and_may_write() {
        let count = Signal::new(1);
        let double = Signal::new(0);
        let scope = Scope::new();
        let (source, target) = (count.clone(), double.clone());
        scope.watch(move || source.get() * 2, move |value| target.set(*value));
        scope.activate();
        assert_eq!(double.peek(), 0);
        count.set(2);
        assert_eq!(double.peek(), 4);
        scope.deactivate();
        count.set(3);
        assert_eq!(double.peek(), 4);
        scope.activate();
        count.set(4);
        assert_eq!(double.peek(), 8);
    }

    #[test]
    fn work_stops_in_reverse_and_may_use_the_scope() {
        let (seen, push) = log();
        let scope = Rc::new(Scope::new());
        scope.activate();
        for id in [1, 2] {
            let (push, weak) = (push.clone(), Rc::downgrade(&scope));
            scope.on_activate(move || {
                let (push, weak) = (push.clone(), weak.clone());
                Subscription::new(move || {
                    push(id);
                    if let Some(scope) = weak.upgrade() {
                        scope.deactivate();
                    }
                })
            });
        }
        scope.deactivate();
        assert_eq!(*seen.borrow(), [2, 1]);
    }
}
