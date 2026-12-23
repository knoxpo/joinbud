# joinbud run

Open the last native build.

```sh
joinbud run [--target native]
joinbud native run
```

## Flags

| Flag              | Effect                                                             |
| ----------------- | ------------------------------------------------------------------ |
| `--target native` | Open the native build of an app whose `package.json` target is web |

## Behaviour

`joinbud run` reads `.joinbud/native/current.json`, the generation selected by the last successful [`joinbud build`](build.md) of a native app, and starts that generation's GPUI host, which starts the Node.js worker. The window title is the `name` in `package.json`; set `JOINBUD_NATIVE_TITLE` or `JOINBUD_NATIVE_WINDOW_SIZE` to change the window. See [Native command line](../native/cli.md#environment-variables).

Without `--target native`, in a web app `run` prints a message pointing to [`joinbud preview`](preview.md) and exits.

## Examples

```sh
joinbud build
joinbud run
```

## Exit status

The host's status when the window is closed. Non-zero when there is no native build, or when run in a web app.
