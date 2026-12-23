# @joinbud/cli

The Joinbud command line and native language server.

```sh
npm install -g @joinbud/cli
joinbud create my-app
cd my-app && bun install && joinbud dev
```

npm installs the prebuilt binary for your platform from an optional dependency (`@joinbud/cli-<platform>`). Supported platforms: macOS (Apple silicon and Intel), Linux glibc (x64 and arm64) and Windows x64. On other systems, or without Node.js, use the install script:

```sh
curl -fsSL https://github.com/knoxpo/joinbud/releases/latest/download/install.sh | sh
```

Every JoinBud product is a component of this command, `joinbud <component> <command>`, for example `joinbud native build`, `joinbud delta explain` or `joinbud gate validate`. The commands for apps need no component name. `joinbud --help` lists them all.

Editors start `joinbud lsp --stdio` from your `PATH`. See the Joinbud documentation for the VS Code and Zed extensions.

Licensed under either of MIT or Apache-2.0 at your option.
