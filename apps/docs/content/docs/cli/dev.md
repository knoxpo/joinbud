# joinbud dev

Start the development server.

```sh
joinbud dev [--bundler vite|bun] [--target web|native] [--entry FILE] [--native-module <file.ts>] [args...]
```

## Flags

| Flag                                        | Effect                                                                                           |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `--bundler vite\|bun`                       | Use Vite or Bun's development server. Defaults to `joinbud.bundler` in `package.json`, then Vite |
| `--target web\|native`                      | Override the app's [target](index.md#targets)                                                    |
| `--entry FILE`, `--native-module <file.ts>` | Native target only: the entry and Rust module, instead of `package.json`                         |
| `args...`                                   | Passed to Vite or Bun unchanged                                                                  |

## Behaviour

Starts Vite with the project's configuration. Every other argument is passed to Vite, for example `joinbud dev --port 4000 --host`. The process replaces itself with Vite on macOS and Linux, so `Ctrl+C` reaches Vite directly.

With `--bundler bun`, it starts Bun's development server on `index.html` instead, which loads the Joinbud plugin from `bunfig.toml`. Other arguments go to Bun, for example `joinbud dev --bundler bun --port=4000 --host=127.0.0.1`. See [the Bun plugin](../bun.md).

## Native target

In a native app, `joinbud dev` runs the development loop of the app's `@joinbud/native` with Node.js 24: it builds, opens the window and watches the project folder, ignoring `.git`, `.joinbud` and `node_modules`. After each change it analyzes again and then:

- if only styles changed, replaces the styles in the running window;
- if code changed, builds a new generation, closes the window and opens the new one;
- if analysis fails, prints the diagnostics and leaves the window as it is.

The entry and the optional Rust module come from `package.json`; `--entry` and `--native-module` override them for one run. `--bundler` is an error with the native target. Stop it with `Ctrl+C`.

## Examples

```sh
joinbud dev
joinbud dev --port 4000 --host
joinbud dev --bundler bun --port=4000
joinbud dev --target native
```

## Exit status

The status of Vite or Bun. With the native target, the host's status when the window is closed.
