# JoinBud Native Types

TypeScript declarations for Stage 1 GPUI hosts and consumers. Import `NativeCommit`, `NativeClick`, `NativeRenderError`, `NativeHostRef`, and the supported JSX contracts using `import type`.

Edit the contracts in `src/index.ts`. Run `bun run --cwd packages/native-types build` from the repository root to emit the declarations in `dist/`.

The worker and host share protocol version 1. A mount emits complete, revisioned host snapshots. Clicks identify an element and the revision where it appeared. Class names are optional strings on host elements and are absent on text nodes.

Native projects using JSX declarations also need the matching React type package. Configure `jsxImportSource` as `@joinbud/native-react` for native-only TSX so TypeScript uses the native tags and props.
