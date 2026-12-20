# Packaging installers

The repository can package one application as an installer: the Orders Desk example, for macOS arm64 and for Debian x64. The scripts show what a distributable native app contains. They are not yet a general `joinbud` command for your own app.

## What an installed app contains

| Part                         | Purpose                                                                           |
| ---------------------------- | --------------------------------------------------------------------------------- |
| The GPUI host                | The window                                                                        |
| Node.js 24.17.0 or Bun 1.4.5 | Runs the worker: the [runtime the app chose](compatibility.md#choose-the-runtime) |
| `worker.cjs`                 | The app and React                                                                 |
| `styles.json`                | Compiled styles                                                                   |
| `compute-server`             | The app's [Rust compute crates](rust-modules.md), when it lists any               |

The installed app uses its bundled runtime and does not look for Node.js, Bun or Rust on the machine. The scripts verify the runtime binary against the SHA-256 you pass before they build with it, and record it in `installer-build.json`.

## Bun instead of Node.js

When the app's `package.json` says `"joinbud": { "runtime": "bun" }`, or you pass `--runtime bun`, the scripts take Bun instead of a Node.js distribution. Download the official Bun 1.4.5 release for the platform, verify it against Bun's published checksums, and pass the binary, its SHA-256 and Bun's license:

```sh
bun run pack:native:macos \
  --artifacts dist/native/stage3-0.3.0 \
  --runtime bun \
  --bun-binary "$bun_dir/bun" \
  --bun-sha256 "$bun_sha256" \
  --bun-license "$bun_dir/LICENSE.md" \
  --destination dist/native/macos-arm64-0.3.0
```

The Linux and Windows scripts take the same options.

## macOS arm64

Download the official `node-v24.17.0-darwin-arm64.tar.xz`, verify it against the Node.js release checksums and extract it. Pass the folder and the SHA-256 of its `bin/node`:

```sh
bun run pack:native:macos \
  --artifacts dist/native/stage3-0.2.5 \
  --node-dist "$node_dist" \
  --node-sha256 "$node_sha256" \
  --destination dist/native/macos-arm64-0.2.5
```

The result is a `.pkg` that installs **JoinBud Orders Desk** into `~/Applications` for the current user:

```sh
installer -pkg <package-path> -target CurrentUserHomeDirectory
```

The app is ad hoc signed and the package is unsigned and not notarized. Gatekeeper will block it on a Mac other than the one that built it. Distributing to other people needs a Developer ID signature and notarization, which the script does not do.

## Debian x64

Build on Debian amd64 with the [Linux prerequisites](installation.md#platform-prerequisites) and `dpkg-dev`, using the verified `node-v24.17.0-linux-x64.tar.xz`:

```sh
bun run pack:native:linux \
  --artifacts dist/native/stage3-0.2.6 \
  --node-dist "$node_dist" \
  --node-sha256 "$node_sha256" \
  --destination dist/native/linux-x64-0.2.6
```

Install on Debian 12 from an X11 session:

```sh
sudo apt install ./JoinBud-Orders-Desk-0.2.6-linux-x64.deb
```

The package is unsigned and ships with a SHA-256 checksum. Start the app from the application menu or with `joinbud-orders-desk`.

## Windows

Builds run on Windows x64, but there is no installer script.
