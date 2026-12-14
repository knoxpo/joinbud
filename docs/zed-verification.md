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

## Paired startup, completion and rename

Run `bun benchmarks/zed.mjs` to capture startup with the prepared profile. The [startup record](../benchmarks/iteration-1.L4/zed-launches.json) contains 30 alternating pairs of fresh Zed processes on the M1 Max. The profile and OS caches were warm. Time to the last required provider's first nonempty diagnostic had a median of 1,996.01 ms without Joinbud and 1,985.72 ms with it. The enabled case also required Joinbud diagnostics. All 390 sampled process IDs across the 60 launches were gone after teardown. RSS and CPU time are process snapshots, not lifetime peaks.

For the edit comparison run `bun scripts/zed-test.ts --measure --control`, then `bun scripts/zed-test.ts --measure`. On line 8, start between the dot and `quantity`. Repeat Escape, Backspace and a dot 30 times, allowing the suggestion to appear each time. Dismiss it, move into the property name and use **F2** to rename it to `units`. Confirm and save. The harness requires a two-edit vtsls response and compares the entire saved file against the expected result.

| Observed in Zed 1.32.0                 | [Control](../benchmarks/iteration-1.L4/zed-measure-control.json) | [Joinbud enabled](../benchmarks/iteration-1.L4/zed-measure-enabled.json) |
| -------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------ |
| vtsls completions containing quantity  | 30                                                               | 30                                                                       |
| Median vtsls response                  | 5.94 ms                                                          | 5.69 ms                                                                  |
| Nearest-rank p95                       | 14.54 ms                                                         | 8.58 ms                                                                  |
| Saved references renamed by TypeScript | 2                                                                | 2                                                                        |

These numbers measure protocol responses, excluding time to paint the suggestions. Filter events to server `vtsls`, method `completed` and labels containing `quantity`. The two sessions had different idle times, screen capture was briefly interrupted between enabled samples and other verification ran during part of the enabled session. The traces establish coexistence and observed latency. They cannot establish a speedup. Regular Zed reopened on its original project and the test settings and fixtures matched their prior hashes.

## Two projects and host restart

Run `bun scripts/zed-test.ts --mixed` with the prepared profile. Zed opens a Joinbud project and an ordinary TypeScript project together. Both contain repeated route-like IDs. The ordinary file binds its own local helper and deliberately assigns a string to a number. The test requires TypeScript error 2322 there and an empty Joinbud diagnostic list. The Joinbud project must still report JB-ROUTE-001 beside TypeScript and Biome diagnostics.

The [two-session trace](../benchmarks/iteration-1.L4/zed-mixed-restart.json) records two native Joinbud sessions, two vtsls processes and two Biome proxies per launch. The harness checks termination before relaunching Zed with both roots, then checks termination again. All 12 observed processes exited. The profile uses explicit server selection, so Zed starts Joinbud for the ordinary worktree too. This exercises a full host restart. The [in-window restart](#joinbud-action-and-in-window-restart) is recorded separately.

## Joinbud action and in-window restart

Run `bun scripts/zed-test.ts --refactor` with the same isolated profile. The fixture opens on the route ID reference. Use the code action menu to choose the Joinbud rename from `invoice_detail` to `invoice-detail` and save. The observer requires a resolved two-edit action, a change notification to all three servers and exact file contents before recording a successful result. In the December 12 attempt the server offered the action, but macOS window capture became unavailable before selection was verified. The harness timed out and restored the test settings and files.

### Result: refactor and restart on the M1 Max, December 13, 2026

This run used an earlier harness revision (`--refactor --restart`) that enabled the toolbar code-actions button and waited for a manual restart from the language server menu. The M1 Max run in Zed 1.32.0 passed both checks. Joinbud process 99528 resolved the two-site edit. Joinbud, vtsls and Biome received version 1, and the saved file matched the expected text. In the same Zed process, replacement Joinbud process 99685 initialized with the synthetic root and opened the saved file at version 0. It returned no diagnostics. [Recorded trace](../benchmarks/iteration-1.L4/zed-refactor-restart.json)

The restart did not happen the way that prompt described. **Restart Server** in the Joinbud submenu stopped that server and removed it from the menu, but no replacement started. **Restart All Servers** then stopped Biome and vtsls as well. All three servers started again together only after the editor was clicked, about 30 seconds later. The verified result is therefore an in-window restart and reattachment through the menu, not a single-server restart that relaunched on its own. The observer was killed without recording an exit event for the original process. The harness confirmed separately that process 99528 was no longer running.

An earlier attempt the same day failed before the save check because the Biome proxy exited 9.5 seconds after launch. That happened while the regular Zed instance was still quitting.

## Hover, highlighting and in-window restart

Run `bun scripts/zed-test.ts --hover --control`, then `bun scripts/zed-test.ts --hover`. The profile enables LSP semantic tokens for TypeScript. Each run waits for the vtsls `semanticTokens/full` response, then runs `editor: hover` on `item.quantity`. The observer records SHA-256 digests of the hover contents and token data, never the payloads. The enabled run requires the same hover and token digests as the control and no Joinbud hover on the ordinary symbol. Results go to `test-results/zed-host/hover-{control,enabled}.json`.

`--refactor` now continues after the saved rename: it runs `editor: restart language server` and requires a new Joinbud process, a fresh `didOpen` of the document and new Joinbud diagnostics while the window stays open. The PIDs are recorded in `refactor.json`.

When the app that launches the test has macOS Accessibility permission, the harness runs these palette actions itself through System Events. Otherwise it prints the keys to press. The code action choice in `--refactor` stays manual.

On December 13, 2026, on an M5 Max without that permission, an enabled `--hover` run recorded the vtsls hover and token digests. The token digest matched a Joinbud-off diagnostics run. The control hover was not completed there. The refactor and restart were recorded on the M1 Max, above.

### Result: hover and highlighting on the M1 Max, December 13, 2026

In Zed 1.32.0 the control run (vtsls and Biome only) and the enabled run (with Joinbud) recorded the same vtsls hover digest and the same `semanticTokens/full` digest. Joinbud returned no hover for the ordinary `item.quantity` symbol. [Control](../benchmarks/iteration-1.L4/zed-hover-control.json) · [Enabled](../benchmarks/iteration-1.L4/zed-hover-enabled.json)

## Route-ID completion and navigation

Run `bun scripts/zed-test.ts --navigate`. The fixture declares the route IDs `home` and `invoice` and opens with the cursor inside the `invoice` reference passed to `matcher.href`. The harness runs **editor: show completions**, then **editor: go to definition**. The observer requires a Joinbud completion list containing both IDs and a Joinbud definition result on the `invoice` declaration line, and writes `navigate.json`.

On December 13, 2026, on the M1 Max in Zed 1.32.0, Joinbud answered the completion in 1.8 ms with `invoice` and `home`, and the definition in 0.9 ms with the declaration on line 2. [Recorded trace](../benchmarks/iteration-1.L4/zed-navigate.json)

### Preparing a profile

The harness expects:

- `.tools/editors/zed-profile`, created by one launch with `--user-data-dir`, with `session.trust_all_worktrees` set so language servers run. The Biome extension and vtsls are installed in it.
- The Joinbud extension in `extensions/installed/joinbud-lsp`: the built `joinbud_zed.wasm` as `extension.wasm`, plus `editors/zed/extension.toml` with a `[lib]` table (`kind = "Rust"`, `version = "0.7.0"`).
- `test-results/zed-workspace`, whose `package.json` depends on `@joinbud/router`. Joinbud analyzes only packages that declare a Joinbud dependency. It also needs a `tsconfig.json` and a `biome.json` with the recommended linter rules.
