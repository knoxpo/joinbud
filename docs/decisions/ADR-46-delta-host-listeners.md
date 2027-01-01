# ADR-46: Delta host listeners

- Status: Accepted (built and tested)
- Scope: `hostListener` in `packages/delta/src/scope.ts`; `useHostListener` in `packages/delta-react` and `packages/delta-preact`; `crates/joinbud-delta/src/scope.rs`
- Related: [ADR-26](ADR-26-delta-standalone-kernel.md), [ADR-31](ADR-31-delta-framework-adapters.md), [ADR-34](ADR-34-delta-rust-port.md)

## Context

Listening on `window`, `document` or an element from Delta code meant `onActivate`, `addEventListener` and a matching `removeEventListener` by hand. The owner asked for one listener API that also carries over to hosts without a DOM.

## Decision

- One function, `hostListener(target, type, handler, options)`, not one per host object. The target is `'window'`, `'document'`, any object with `addEventListener`, or a function returning one or nothing.
- It is an effect that attaches and returns the detach. That gives scope ownership, re-attachment on reactivation and signal targets with no new machinery.
- ADR-26 holds: no DOM types and no dependency. The target is typed by shape, the names are looked up on `globalThis` when the listener attaches, and the event type is read from the target's own `on<name>` property.
- React and Preact get `useHostListener`. Angular and Vue have their own listener syntax and get no wrapper.
- JoinBud Native needs no adapter: its worker already installs `window` and `document`.
- Rust events are typed and have no global source, so the application forwards a host event into a `HostEvents<E>` once and `Scope::host_listener` attaches to that. The crate does not depend on GPUI. A Rust `Scope` is disposed by dropping it, and `Scope::watch` names its source.

## Native key events

The GPUI host used to send a key only from an element with a React handler for it, so a `document` listener heard nothing while the focus was elsewhere. It now sends every key press once, from a keystroke interceptor: to the focused element, or with ID 0 to the document when nothing has focus. The worker bubbles it as a browser does. The per-element key senders are gone, so an ancestor handler can no longer run twice for one press.

Limits:

- `keyup` is sent only while an element has focus. GPUI has no hook that sees every release.
- A modifier pressed on its own sends nothing, as before.
- Mouse and click events are unchanged: they come only from elements that listen.
- Keys typed into a web view go to the web view, not to the app.

## Evidence

- `bun test packages/delta`, `cargo test -p joinbud-delta`
- `bun run --cwd packages/delta-react test:browser`, `bun run --cwd packages/delta-preact test:browser`
- `node --test tests/fixtures/native/renderer/host-listener.test.mjs`
- `cargo test --manifest-path packages/native/host/Cargo.toml` (`keys_reach_the_worker_with_and_without_focus`, a GPUI test window)
