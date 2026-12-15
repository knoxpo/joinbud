#!/usr/bin/env bun
/** `joinbud-bun build [--outdir DIR]`: the production build `joinbud build --bundler bun` runs. */

import { relative } from 'node:path';
import { build } from './index.ts';

const [command, ...rest] = process.argv.slice(2);
if (command !== 'build' || (rest.length && (rest.length !== 2 || rest[0] !== '--outdir'))) {
  console.error('Usage: joinbud-bun build [--outdir DIR]');
  process.exit(2);
}
try {
  const result = await build({
    routes: true,
    transforms: true,
    outdir: rest[1] ?? 'dist',
    compiler: { binary: process.env.JOINBUD_COMPILER },
  });
  for (const output of result.outputs)
    if (output.kind !== 'sourcemap')
      console.log(`${relative(process.cwd(), output.path)}  ${(output.size / 1024).toFixed(2)} kB`);
} catch (error) {
  for (const log of error instanceof AggregateError ? error.errors : [error])
    console.error(String(log));
  process.exit(1);
}
