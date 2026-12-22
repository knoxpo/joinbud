import { copyFileSync, mkdirSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { $ } from 'bun';

if (process.platform !== 'darwin' || process.arch !== 'arm64') {
  throw new Error('The Flux addon build supports macOS arm64');
}

const root = resolve(import.meta.dir, '../../..');
const metadata = await $`cargo metadata --locked --no-deps --format-version 1`.cwd(root).json();
await $`cargo build --locked --release -p joinbud-flux-napi`.cwd(root);

const directory = resolve(import.meta.dir, '../dist/native');
const addon = join(directory, 'joinbud-flux.node');
const staging = `${addon}.${process.pid}.tmp`;
mkdirSync(directory, { recursive: true });
copyFileSync(join(metadata.target_directory, 'release/libjoinbud_flux_napi.dylib'), staging);
renameSync(staging, addon);
