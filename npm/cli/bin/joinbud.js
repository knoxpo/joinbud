#!/usr/bin/env node
// Launch the native Joinbud CLI from the platform package npm installed alongside this one.

const { spawnSync } = require('node:child_process');
const { dirname, join } = require('node:path');

const libc = () => {
  if (process.platform !== 'linux') return '';
  const report = process.report?.getReport?.();
  return report?.header?.glibcVersionRuntime ? '-gnu' : '-musl';
};
const platform = `${process.platform}-${process.arch}${libc()}`;
const name = `@joinbud/cli-${platform}`;
const exe = process.platform === 'win32' ? '.exe' : '';

let directory;
try {
  directory = dirname(require.resolve(`${name}/package.json`));
} catch {
  console.error(
    `joinbud: no prebuilt CLI for ${platform}. Install ${name}, or use the archives at https://github.com/knoxpo/joinbud/releases`,
  );
  process.exit(1);
}
const result = spawnSync(join(directory, `joinbud${exe}`), process.argv.slice(2), {
  stdio: 'inherit',
  env: {
    ...process.env,
    JOINBUD_COMPILER: process.env.JOINBUD_COMPILER ?? join(directory, `joinbud-compiler${exe}`),
  },
});
if (result.error) {
  console.error(`joinbud: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? (result.signal ? 1 : 0));
