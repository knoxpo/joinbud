# B-DESKTOP: one small app as Joinbud Native, Electron and Tauri

One app, built three ways: a window with a counter, an **Increment** button and a list of 1,000 rows, all rendered by React 19.3.1. The app clicks its own button 100 times, 10 ms apart, starting 12 s after mount. The native app calls the button's handler. The web app calls `click()` on the DOM button.

| Variant          | Source                                                                                                                                                                                        |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `native`         | `joinbud create --target native` with [`native/App.tsx`](native/App.tsx), built by `joinbud build`. The host is Cargo's dev profile, as the CLI and the Orders Desk installers ship it today. |
| `native-release` | The same app and host crate with the same lockfile, built with `cargo build --release --locked`.                                                                                              |
| `electron`       | [`web/main.jsx`](web/main.jsx) bundled by Bun, loaded by [`electron/main.cjs`](electron/main.cjs), packaged by `@electron/packager` with asar.                                                |
| `tauri`          | The same page in a Tauri 2 window ([`tauri/`](tauri)), built by `tauri build --bundles app`.                                                                                                  |

The two native variants are packaged like the Orders Desk installer. Each `.app` contains a launcher script, the GPUI host, Node 24.17.0, the worker bundle and the compiled styles. The launcher sets the window to 480 × 640, the size of the Electron and Tauri windows.

## Run it

Run it on macOS arm64 with Bun 1.4.5, Node 24.17.0 on `PATH` and Rust 1.100.1. From the checkout:

```sh
bun install --frozen-lockfile --ignore-scripts
bun run build:native
cargo build -p joinbud-cli -p joinbud-compiler
caffeinate -du bun benchmarks/desktop/run.ts --only native,native-release
```

Run it from an unlocked session and leave the Mac alone while it runs, about 8 minutes for the two native variants. The windows must stay on screen: GPUI stops drawing while its window is hidden or the display is off, and a launch that draws nothing in 30 s stops the run. `caffeinate -du` keeps the display awake.

`--only` takes any of `native`, `native-release`, `electron` and `tauri`, and all four is the default. The `electron` and `tauri` variants download their toolchains. npm installs `electron` 45.8.2, which fetches the Electron binary, and `@electron/packager` 20.3.1. npx runs `@tauri-apps/cli` 2.13.1, and Cargo fetches `tauri` 2.13.1 and `tauri-build` 2.8.1 with their dependencies. Neither variant has a lockfile, so transitive versions resolve at build time. The report records the Electron and Tauri versions that were installed. Builds go to `.cache/desktop-bench/`. `--runs N` sets the number of rounds (10 by default), `--smoke` runs one round and `--skip-build` reuses the last build.

Each variant first gets one unrecorded warm-up launch. Its timings are kept as `firstLaunch`. Each round then launches every variant once, rotating the order between rounds. The runner records four measurements.

- **Size**: the sum of the file sizes in the `.app`, and `du -sk` of it.
- **Launch to first frame**: time from `spawn` of the bundle's executable to the first frame of app content. For native, that is the GPUI host's first `render` with the counter, from `JOINBUD_NATIVE_TRACE=1`. For web, it is the first `requestAnimationFrame` after React mounts. The OS file cache is warm, since a truly cold start needs `sudo purge`.
- **Idle memory**: 10 s after the first frame, the `phys_footprint` from `footprint(1)` summed over every process the app owns, the same figure Activity Monitor shows as Memory. Native owns the host and its Node worker. Electron owns its main process and its helpers. Tauri owns its process plus the WebKit XPC processes that appear when it launches. RSS is recorded too.
- **Memory after clicks**: the same sum taken 2 s after React commits the 100th click. `finalFrameMs` records whether the window also drew that count.

The report goes to `test-results/desktop.json`. It holds every launch's raw samples with per-process footprints, quartiles per variant, sizes, the hash of each input at the recorded commit, hardware and tool versions. `bun benchmarks/records.ts` recomputes the archived summaries from the raw rows and checks the input hashes against Git.

## Result

The December 20, 2026 run at `134ed90` on an M5 Max with 36 GiB RAM on AC power, macOS 27.0 (26A428), with Bun 1.4.5, Node 24.17.0 and Rust 1.100.1, is [archived](macos-arm64.json). Each variant had 10 rounds, and every launch drew its final frame. Medians, with the interquartile range in brackets:

| Variant          | App size  | Launch to first frame | Idle memory          | Memory after 100 clicks |
| ---------------- | --------- | --------------------- | -------------------- | ----------------------- |
| `native`         | 188.4 MiB | 271 ms (182–292)      | 80.6 MiB (80.2–81.0) | 233.9 MiB (146.6–254.1) |
| `native-release` | 130.9 MiB | 227 ms (192–242)      | 81.4 MiB (80.3–82.2) | 256.5 MiB (147.5–259.9) |

The Node 24.17.0 runtime is 115 MiB of each bundle. The GPUI host is 73 MiB in the dev profile and 15 MiB in the release profile. The unrecorded warm-up launch, the first after the build, took 1,424 ms for `native` and 1,128 ms for `native-release`.

Idle memory is the GPUI host at about 58 MiB plus the Node worker at about 23 MiB. After 100 clicks the worker holds about 41 MiB in every launch. The host splits into two groups. In 7 of the 20 launches it held 65–77 MiB, for a total of 106–119 MiB. In the other 13 it held 187–227 MiB, for a total of 230–268 MiB. Both profiles fall into both groups, and every launch drew its final frame, so occlusion does not explain the split. The medians land in the upper group and the interquartile ranges cover both. What makes the host grow while it redraws the 1,000-row list has not been investigated.

## Limits

- One Mac and one run, covering the two native variants only. The Electron and Tauri variants have not run yet, because their toolchains were not downloaded for this archive. Their sources and build steps are in this folder, but no number on this page comes from them.
- The native host draws frames only while the window is visible. macOS does not always bring a window to the front when a background process launches it, and other windows can cover it. The memory figures depend on whether frames were drawn, so `finalFrameMs` is kept for every launch.
- The app clicks itself, so these figures measure state updates and the frames after them. No OS-level input is involved.
