# Zed editor verification

On December 12, 2026 at 19:52 IST, Zed 1.32.0 on macOS arm64 opened the synthetic TypeScript application in its dedicated project-local profile. The Joinbud extension was 0.0.1, vtsls was 0.3.0 and the Biome extension was 0.3.2 with Biome 2.6.10.

All three servers initialized with the synthetic workspace URI and received `textDocument/didOpen` for the same file at version 0. The observer forwarded each server’s original stdio stream. The diagnostics gate exited successfully. [Recorded Zed session](../benchmarks/iteration-1.L4/zed-diagnostics.json)

| Server         | Evidence from the real host session                                                                                                                                         |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Native Joinbud | Zed sent `textDocument/diagnostic`. The response reported `JB-ROUTE-001` for a duplicate route and `JB-ROUTE-002` for an unknown target.                                    |
| vtsls          | `textDocument/publishDiagnostics` included TypeScript code 2322. The fixture contains a string assigned to a number and a route target rejected by the inferred route type. |
| Biome          | `textDocument/publishDiagnostics` included `lint/suspicious/noDebugger` for the fixture’s debugger statement.                                                               |

## Repeat the diagnostics check

Build the current native CLI and JavaScript packages. With the prepared Zed profile under `.tools/editors/zed-profile` and workspace under `test-results/zed-workspace`, run `bun scripts/zed-test.ts`. The optional `ZED_BINARY`, `ZED_TEST_NODE` and `JOINBUD_CLI` variables select local executables. The test reads the existing Biome path from the fixture profile and resolves vtsls from that profile’s installed language server.

The harness launches a child with `ZED_STATELESS=1` and a dedicated user-data directory. It temporarily enables worktree trust in that profile while the synthetic project is open. At teardown it stops the child it launched, restores the fixture and profile files, and releases the test lock. The run writes observed rule codes, document versions and method names to `test-results/zed-host/diagnostics.json`. It records no document text. [Zed worktree trust](https://zed.dev/docs/worktree-trust)

## Verify the interactive operations

Run `bun scripts/zed-test.ts --interactive` and select **joinbud-zed-verification.ts** in the **zed-workspace** window. Keep the terminal visible and wait for each confirmation before continuing. The test uses Zed’s built-in [command palette](https://zed.dev/docs/getting-started) and leaves your keyboard shortcuts alone.

1. On line 8 place the cursor between the dot and `quantity` in `item.quantity;`. Press **Command+Shift+P**, choose `editor: show completions` and press **Return**. Leave the suggestion open until the terminal confirms that vtsls returned `quantity`.
2. Press **Escape**, then **Space**. Leave this change unsaved. All three servers must receive the changed document while the saved file retains its original contents.
3. When the terminal confirms the unsaved edit, press **Command+Shift+P**, choose `editor: format` and press **Return**. The test waits for Biome to return edits for the entire document.
4. At the save prompt, press **Command+S**. The test checks the formatted file and the absence of any Joinbud formatting request.

The runner allows ten minutes per operation and records observed steps in `test-results/zed-host/interactive.json`. If a previous run is still waiting for the completion shortcut, use the same palette command in that window. If it has timed out, start a new run. [Zed completion commands](https://zed.dev/docs/completions) · [Zed editor actions](https://zed.dev/docs/all-actions)

## Interactive result on December 12, 2026

The first shortcut-based attempt recorded no completion request. At 21:53 IST the command palette run passed all four checks in Zed 1.32.0. The [interactive trace](../benchmarks/iteration-1.L4/zed-interactive.json) records the following sequence.

- All three servers opened version 0 and reported their own diagnostics. At line 8, column 6, vtsls returned `quantity`.
- All three servers received version 1 while the original file remained unchanged on disk.
- Zed sent the formatting request to Biome alone. Biome returned 44 edits and all three servers received version 2. Joinbud received the save notification. The harness checked the saved text for `const item = { quantity: 2 }` and exited successfully.

After teardown, the fixture and test settings matched their pre-run SHA-256 hashes. The harness terminates its isolated host after saving. This run does not measure graceful shutdown, rename or latency.
