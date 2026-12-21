// Builds crates/joinbud-decorators to WASM (dist/lower.wasm, the fallback every install gets)
// and this host's Node-API addon (native/, used only inside the workspace).
import { fileURLToPath } from 'node:url';
import { $ } from 'bun';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const target = `${root}target/decorators-wasm`;
await $`cargo build -q -p joinbud-decorators --target wasm32-unknown-unknown --release`
  .cwd(root)
  .env({
    ...process.env,
    CARGO_TARGET_DIR: target,
    CARGO_PROFILE_RELEASE_OPT_LEVEL: 'z',
    CARGO_PROFILE_RELEASE_LTO: 'true',
    CARGO_PROFILE_RELEASE_CODEGEN_UNITS: '1',
    CARGO_PROFILE_RELEASE_PANIC: 'abort',
  });
await $`mkdir -p dist`;
const built = `${target}/wasm32-unknown-unknown/release/joinbud_decorators.wasm`;
// wasm-opt is optional: it shrinks the module by about half.
if ((await $`which wasm-opt`.nothrow().quiet()).exitCode === 0)
  await $`wasm-opt -Oz --strip-debug ${built} -o dist/lower.wasm`;
else await $`cp ${built} dist/lower.wasm`;

// Releases ship the addon as @joinbud/decorators-<platform>; see scripts/release.ts.
await $`cargo build -q -p joinbud-decorators-napi --release`.cwd(root);
const lib =
  process.platform === 'win32'
    ? 'joinbud_decorators_napi.dll'
    : `libjoinbud_decorators_napi.${process.platform === 'darwin' ? 'dylib' : 'so'}`;
await $`mkdir -p native`;
// Replace the file rather than overwrite it: macOS kills a process that loads a signed
// library modified in place.
await $`rm -f native/joinbud-decorators.node`;
await $`cp ${root}target/release/${lib} native/joinbud-decorators.node`;
