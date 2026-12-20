# How it works

This page follows a native app through its whole life: how it is built, how it starts, what happens when the user clicks, how a calculation in Rust gets back to the screen, how the window changes, how development reloads it, and how it stops. Each section has a diagram, and each step names the part of JoinBud that does it. Read it once before you debug, and keep [the host protocol](protocol.md) open for the exact messages.

## The three processes

A running native app is up to three operating-system processes. Each owns one job and none of them shares memory with another.

| Process          | Written in | Owns                                                                                 |
| ---------------- | ---------- | ------------------------------------------------------------------------------------ |
| GPUI host        | Rust       | Windows, layout, painting, keyboard focus, scrolling, hit-testing and web views      |
| Worker           | Node.js    | Your React components, hooks, state, effects and npm packages                        |
| `compute-server` | Rust       | Your [compute crates](rust-modules.md), when the app lists any; started on first use |

The host and the worker talk over the worker's standard input and output, one JSON message per line. The worker and `compute-server` talk the same way. The host never runs your JavaScript and the worker never draws a pixel.

## Build cycle

`joinbud build` turns a React project into those processes. Nothing in your source is rewritten for the desktop: the same entry file could render in a browser.

```mermaid
flowchart LR
  Entry["src/App.tsx and its imports"] --> Analyze["analyze: elements, props, classes, imports"]
  Analyze --> Bundle["bundle: worker.cjs"]
  CSS["Tailwind CSS"] --> Styles["compile: styles.json"]
  Crates["compute crates"] --> Cargo["cargo build: compute-server"]
  Host["GPUI host crate"] --> HostBin["cargo build: host binary"]
  Bundle --> Generation["build generation and manifest.json"]
  Styles --> Generation
  Cargo --> Generation
  HostBin --> Generation
```

1. **Analyze.** The entry and everything it imports is read without being run. Unsupported elements, props, classes and imports stop the build with a file, line and column. See [the native command line](cli.md).
2. **Bundle.** Your code, React and the renderer from `@joinbud/native-react` become one `worker.cjs`. Imports of `virtual:joinbud/compute/<crate>` become generated bindings.
3. **Compile styles.** Every Tailwind class the app uses is compiled once into `styles.json`, so the host never parses CSS at run time. See [styling](styling.md).
4. **Compile Rust.** The host is built once and reused. Compute crates are linked into one `compute-server`.
5. **Record.** `manifest.json` lists each file with its hash, the build profile and the toolchain. `joinbud run` opens the last successful generation.

## Startup lifecycle

```mermaid
sequenceDiagram
  participant OS as Operating system
  participant Host as GPUI host
  participant Worker as Worker (Node.js)
  OS->>Host: launch the app
  Host->>Host: load styles.json, open the main window
  Host->>Worker: spawn node worker.cjs
  Note over Worker: mount the renderer, install window and document
  Note over Worker: import your entry, render the default export
  Worker->>Host: commit, revision 1, the whole element tree
  Note over Host: lay out and paint
  Host->>Worker: layout, the bounds of measured elements
  Note over Worker: effects that read sizes run with real bounds
```

The worker mounts the renderer before it imports your code, so `window` and `document` already exist when your modules run at the top level. Until the first commit arrives the host shows an empty window. `console.log` is redirected to standard error, because standard output carries the protocol.

## Interaction cycle

This is the loop that runs for every click, keystroke and selection. It is the most important diagram on the page.

```mermaid
sequenceDiagram
  actor User
  participant Host as GPUI host
  participant Worker as Worker (React)
  User->>Host: click the Increment button
  Host->>Host: hit-test: the element with id 4
  Host->>Worker: click, id 4, revision 7
  Worker->>Worker: is revision 7 still the latest? if not, drop the click
  Note over Worker: dispatch a DOM-style event: capture, target, bubble
  Note over Worker: onClick runs inside a discrete React update
  Note over Worker: setCount: React renders and reconciles
  Worker->>Host: commit, revision 8, the whole element tree
  Host->>Host: keep focus, scroll and selection by id, repaint
  Host->>User: the new count on screen
```

Four rules make this loop predictable:

- **Every event names what the user saw.** The host stamps each event with the revision it was showing. The worker drops a click that names an older revision, because the button under the pointer may have meant something else by then. Other events, such as typing, are applied even if they are one frame behind.
- **Handlers run like they do in React DOM.** The event goes through capture and bubble phases, `stopPropagation` and `preventDefault` work, and state updates from one event are rendered together.
- **A commit is the whole tree, not a patch.** After React commits, the renderer sends every visible element again with the next revision. The host ignores any commit that is not newer than the one it shows.
- **Ids are stable.** An element keeps its `id` for as long as it is mounted, including when keyed children are reordered. The host uses the id to keep keyboard focus, scroll position, text selection and table selection across commits.

A field the app does not control still updates: when an `input` or `change` event leaves React with nothing to render, the worker commits anyway, so a checkbox shows its tick without an `onChange` handler.

## Computation cycle

Where a calculation runs decides how the app waits for it. Plain JavaScript runs in the worker during the handler. A function from a compute crate runs in `compute-server` and returns a promise.

```mermaid
sequenceDiagram
  participant Host as GPUI host
  participant Worker as Worker (React)
  participant Rust as compute-server
  Host->>Worker: input, id 9, value "12"
  Note over Worker: setQuantity(12), commit shows "Calculating…"
  Worker->>Host: commit, revision 12
  Worker->>Rust: subtotal(12, 499), started on first call
  Rust-->>Worker: 5988
  Note over Worker: setCents(5988), React renders
  Worker->>Host: commit, revision 13
```

- **The window never waits for Rust.** A compute call is asynchronous, so render a placeholder and set state when it settles, as in [Rust modules](rust-modules.md#call-it).
- **One call at a time.** `compute-server` answers calls in order. Keep each call short, or move long work out of the interaction path.
- **Failures are values.** A Rust `Err` rejects the promise with a `ComputeError`. If the process crashes, the call is rejected and the next call starts it again.

## View-change cycle

Everything the user sees is derived from the latest commit. To change the view, change React state; the host follows.

```mermaid
stateDiagram-v2
  [*] --> Mounted: element appears in a commit, gets an id
  Mounted --> Updated: props or text change, same id
  Updated --> Updated: later commits
  Mounted --> Moved: keyed reorder, same id
  Moved --> Updated
  Updated --> Removed: element leaves the tree
  Mounted --> Removed
  Removed --> [*]: host drops its focus, scroll and widget state
```

The same rule covers the parts of a desktop app that are not boxes on a page:

| You render                     | The host                                                              | Events back to the worker               |
| ------------------------------ | --------------------------------------------------------------------- | --------------------------------------- |
| A `native-window` element      | Opens an operating-system window, retitles it, closes it when removed | `close`, `resize`, `focus`, `blur`      |
| A `native-split`               | Draws resizable panes                                                 | `resize` with the new sizes             |
| A `native-tabs` strip          | Draws tabs and drag-to-reorder                                        | `select`, `reorder`, `close`            |
| A `native-webview` or `iframe` | Creates a platform web view on an allowed origin                      | `navigate`, `load`, `message`           |
| A focus or URL request         | Moves focus or opens the default browser on the next frame            | `focus`, `blur` as focus actually moves |

Commands such as `ref.current.focus()` are the only messages that ask the host to do something outside the tree. See [windows](windows.md) and [web views](webview.md).

## Development loop

`joinbud dev` keeps a window open and watches the project. What it does with a saved file depends on what the file changed.

```mermaid
flowchart TD
  Save["you save a file"] --> Wait["wait 150 ms for more changes"]
  Wait --> Prepare["analyze, bundle and compile styles"]
  Prepare --> Passed{"analysis passed?"}
  Passed -->|no| Report["print diagnostics, keep the last window"]
  Passed -->|yes| Same{"same application code?"}
  Same -->|yes, styles only| Swap["write styles.json, the host reloads it"]
  Same -->|no| Rebuild["build a new generation"]
  Rebuild --> Restart["close the window, open the new build"]
  Swap --> Live["React state kept"]
  Restart --> Lost["React state starts over"]
```

A style change replaces `styles.json` atomically and the running host repaints with the new rules. Any change to code, including a `.rs` file in a listed crate, rebuilds and restarts the window. Edits that fail analysis never replace a working window.

## Shutdown

```mermaid
sequenceDiagram
  actor User
  participant Host as GPUI host
  participant Worker as Worker (React)
  participant Rust as compute-server
  User->>Host: close the last window
  Host->>Worker: close standard input
  Note over Worker: unmount the React tree, effect cleanups run
  Worker->>Rust: stop
  Note over Worker: flush queued output, exit
  Host->>Host: quit
```

Put cleanup in effect cleanups: they run on a normal close. If the worker exits first, for example after an uncaught error, the host keeps the last tree on screen and shows the error. A stopped worker is not restarted.

## Where each part lives

| Step                                     | Package or file                                                     |
| ---------------------------------------- | ------------------------------------------------------------------- |
| Analyze, bundle, build, run, dev         | `@joinbud/native`, driven by [`joinbud`](../cli/index.md)           |
| Renderer, events, commits, revisions     | `@joinbud/native-react` (`mount`)                                   |
| Message and element types                | `@joinbud/native-types`                                             |
| Windows, layout, paint, input, web views | The GPUI host binary built from `@joinbud/native`                   |
| Rust calls                               | `compute-server`, built from your [compute crates](rust-modules.md) |

## Next

- [Basic usage](basic-usage.md): build a small app that uses each cycle.
- [The host protocol](protocol.md): every message and field.
- [Elements](elements.md) and [styling](styling.md): what the host can draw.
