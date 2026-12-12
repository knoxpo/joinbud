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

The diagnostics run leaves ordinary completion, an unsaved change and applied document formatting unverified. To exercise those operations, run `bun scripts/zed-test.ts --interactive` and select the **joinbud-zed-verification.ts** tab in the **zed-workspace** window. Follow the prompts in order.

1. At line 8, immediately after `item.`, press **Command+Option+1**. The test waits for vtsls to return the `quantity` completion.
2. Press **Escape**, then **Space**. All three servers must receive the changed document while the saved file retains its original contents.
3. Press **Command+Option+2**. The test waits for a nonempty Biome formatting response.
4. Press **Command+S**. The test checks the formatted file and the absence of any Joinbud formatting request.

The shortcuts exist only in the temporary fixture keymap. The runner allows ten minutes per operation and records observed steps in `test-results/zed-host/interactive.json`. [Zed completion commands](https://zed.dev/docs/completions) · [Zed editor actions](https://zed.dev/docs/all-actions)

The subsequent interactive run again observed all three diagnostic providers. Desktop control expired before the first completion request. The harness timed out at that step, restored the fixture and released its lock. Completion, unsaved editing and formatting remain open for this host.
