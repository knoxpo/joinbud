#!/usr/bin/env node
/**
 * joinbud-decorators typecheck [-p tsconfig.json] [--tsc path]
 * joinbud-decorators lsp --stdio [--tsc path]     language server proxy for TS 7 (tsgo)
 */
import { startProxy } from './lsp.ts';
import { typecheck } from './typecheck.ts';

const [command, ...args] = process.argv.slice(2);
const flag = (names: string[]) => {
  const i = args.findIndex((a) => names.includes(a));
  return i === -1 ? undefined : args[i + 1];
};
if (command === 'typecheck') {
  const result = typecheck({ project: flag(['-p', '--project']), tsc: flag(['--tsc']) });
  if (result.output) console.log(result.output);
  process.exit(result.exitCode);
} else if (command === 'lsp' && args.includes('--stdio')) {
  startProxy({ tsc: flag(['--tsc']) });
} else {
  console.error(
    'Usage: joinbud-decorators typecheck [-p tsconfig.json] [--tsc path]\n       joinbud-decorators lsp --stdio [--tsc path]',
  );
  process.exit(2);
}
