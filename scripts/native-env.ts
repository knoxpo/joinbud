import { existsSync } from 'node:fs';
import { delimiter, resolve } from 'node:path';

const tools = resolve(import.meta.dir, '../.tools');
const bin = resolve(tools, 'cargo/bin');
const local = existsSync(resolve(bin, process.platform === 'win32' ? 'cargo.exe' : 'cargo'));

/** Use the project-scoped Rust installation when present, or the contributor's selected PATH. */
export const nativeEnvironment = {
  ...process.env,
  RUSTDOCFLAGS: [process.env.RUSTDOCFLAGS, '-D warnings'].filter(Boolean).join(' '),
  ...(local && {
    CARGO_HOME: resolve(tools, 'cargo'),
    RUSTUP_HOME: resolve(tools, 'rustup'),
    PATH: [bin, process.env.PATH].join(delimiter),
  }),
};
