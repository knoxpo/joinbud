# joinbud package

Stage a standalone Bun server for the production build.

```sh
joinbud package --target bun [--out DIR]
```

## Flags

| Flag           | Effect                                                  |
| -------------- | ------------------------------------------------------- |
| `--target bun` | The server to stage. `bun` is currently the only target |
| `--out DIR`    | Destination directory. Defaults to `joinbud-bun`        |

## Behaviour

Copies the production build into a new directory with a `public/` folder, a `files.json` manifest and a `server.ts` for Bun. The destination must not exist and must be outside `dist`. In a native app, `package` exits with an error: a native build is under `.joinbud/native`.

The server answers `GET` and `HEAD` for the listed files, serves `index.html` for other HTML requests so client-side routes work, and listens on `127.0.0.1:3000`. Set `HOST` and `PORT` to change that.

## Examples

```sh
joinbud package --target bun
joinbud package --target bun --out release/web
cd joinbud-bun
bun server.ts
```

## Exit status

Non-zero when the destination exists or is inside `dist`.
