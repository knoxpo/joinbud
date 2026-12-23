# Native

JoinBud Native builds a React application into a desktop window drawn by GPUI. There is no browser, WebView or Electron in the result. It is a separate preview track: an ordinary React project can use it without installing any other JoinBud package.

The packages are not on npm yet. They are built and packed from the repository, and every version on these pages is the one the repository tests.

## Start here

| Step                       | Read                                                                                      |
| -------------------------- | ----------------------------------------------------------------------------------------- |
| Install Bun, Node and Rust | [Installation](installation.md)                                                           |
| Open a first window        | [Quick start](quick-start.md)                                                             |
| Understand the lifecycle   | [How it works](how-it-works.md): build, startup, interaction, computation and view cycles |
| Grow it into a real app    | [Basic usage](basic-usage.md): input, effects, windows and Rust                           |

## How an app runs

A native build has two processes. The GPUI host is a Rust program that owns the window, layout, painting and input. A Node.js worker runs your React components and your npm dependencies. The two exchange one JSON message per line over the worker's standard input and output.

```layers What runs while a native app is open
# compute-server | Optional process for your Rust functions
- [Compute crates](rust-modules.md): Rust functions that your TypeScript imports and awaits. The process starts on the first call
# * Worker | A Node.js or Bun process that runs your JavaScript
- [React components](basic-usage.md): State, hooks, keys and effects behave as they do in React DOM
- [npm packages](compatibility.md): Bundled with your code. Every built-in module of the runtime is available
- [Typed routes](api.md): Optional. Handlers that the app calls in the same process
# Messages | One line of JSON each, over standard input and output
- [Commits](protocol.md): From the worker: the whole element tree after each render, with a revision number
- [Commands](protocol.md): From the worker: move focus, open a link, send a message to a web view
- [Events](protocol.md): From the host: clicks, text, keys, focus and sizes, with the revision the user saw
# GPUI host | A Rust process that owns everything on the screen
- [Layout and painting](styling.md): Draws the tree with the styles compiled from your Tailwind classes
- [Windows](windows.md): Opens one operating-system window for each native-window element
- [Web views](webview.md): Places a page of the system's browser engine over an element, on macOS and Windows
```

React renders through a custom renderer, so state, hooks, keys and effects behave as they do in React DOM. After each render the worker sends the whole element tree as a commit. The host draws it and sends back clicks, text input and row selections. See [the host protocol](protocol.md) for the messages.

## Packages

| Package                   | Use it for                                                                 |
| ------------------------- | -------------------------------------------------------------------------- |
| `@joinbud/native`         | The engine behind `joinbud` for native apps: analyze, build, run, dev, lsp |
| `@joinbud/native-react`   | The React renderer and the JSX types for native elements                   |
| `@joinbud/native-types`   | Types of elements, events and commits                                      |
| `@joinbud/native-compat`  | Which npm packages and Node APIs are verified, and import diagnostics      |
| `@joinbud/native-api`     | Typed routes and handlers, called in-process or over HTTP                  |
| `@joinbud/native-server`  | An optional HTTP server for those handlers                                 |
| `@joinbud/native-vite`    | Optional: choose the desktop entry in an existing Vite config              |
| `@joinbud/native-joinbud` | Optional: JoinBud signals, services, routing and forms in a native app     |

Only `@joinbud/native-joinbud` depends on the JoinBud framework. The other seven do not import signals, dependency injection, forms or the router.

## Build profiles

| Profile         | Selected by                 | User interface | Your code                                                                                   |
| --------------- | --------------------------- | -------------- | ------------------------------------------------------------------------------------------- |
| `compatibility` | no Rust                     | GPUI           | Everything runs in the worker                                                               |
| `hybrid`        | `compute` or `nativeModule` | GPUI           | Compute crates or one selected TypeScript function run as Rust; the rest runs in the worker |

The build manifest records the profile. A build never switches profile on its own. See [Rust modules](rust-modules.md) for what the Rust path accepts.

## Supported platforms

| Platform            | Graphics         | Notes                                           |
| ------------------- | ---------------- | ----------------------------------------------- |
| macOS arm64         | Metal            | Needs an Xcode toolchain                        |
| Linux x64 and arm64 | Vulkan or OpenGL | X11 only; run from a session with `DISPLAY` set |
| Windows x64         | Direct3D 11      | Runs under emulation on Windows on Arm          |

## Known limits

This is a preview. These limits are current behavior, not plans:

- **Editing code restarts the window.** `joinbud dev` updates a stylesheet-only change in the running window. Any change to a component rebuilds and relaunches, and React state is lost.
- **A partial DOM.** Every HTML element renders and React events work, but the DOM is a subset: no `document.createElement`, `innerHTML` or canvas, and measurements arrive one frame late. Libraries that build their own DOM nodes do not run. See [elements](elements.md).
- **A Tailwind subset.** CSS that GPUI cannot draw, such as transforms and filters, is skipped with a warning. See [styling](styling.md).
- **Web views on macOS and Windows only.** On Linux a `native-webview` or `iframe` shows a notice instead of the page, and native content cannot be drawn over a web view. See [web views](webview.md).
- **Editor support is diagnostics only.** The language server reports errors; it has no hover or completion.
- **Debug host builds.** The CLI has no release-profile option yet.
- **A stopped worker is not restarted.** If the worker exits, the window shows an error in place of the app.
- **Compatibility evidence covers one target.** Packages are marked `supported` only on macOS arm64 with Node 24.17.0. Elsewhere they are reported as `analyzable`.
- **Installers are not notarized.** The macOS package is ad hoc signed and the Debian package is unsigned.
