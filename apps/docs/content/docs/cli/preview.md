# joinbud preview

Serve the web production build.

```sh
joinbud preview [vite args...]
```

## Flags

Every argument goes to `vite preview`, such as `--port`.

## Behaviour

Serves the verified `dist` output with `vite preview`, whichever bundler built it, so it needs `vite` installed. Run [`joinbud build`](build.md) first. In a native app, `preview` exits with an error pointing to [`joinbud run`](run.md).

## Examples

```sh
joinbud preview
joinbud preview --port 4173
```

## Exit status

The status of `vite preview`.
