# Joinbud for VS Code

Native Joinbud diagnostics, completion, navigation and route-ID refactors for TypeScript and TSX workspaces, and for Rust compute crates once a TypeScript file has started the server.

The extension starts the `joinbud` language server for workspace folders whose `package.json` depends on an `@joinbud/*` package. It runs alongside the built-in TypeScript server and Biome.

## Requirements

Install the Joinbud CLI so `joinbud` is on your `PATH`:

```sh
npm install -g @joinbud/cli
```

Or set **Joinbud: Server Path** (`joinbud.serverPath`) to an absolute path to the executable.

## Commands

- **Joinbud: Restart Language Server** reconnects every Joinbud client, for example after you update the CLI.

Untrusted workspaces are not supported.
