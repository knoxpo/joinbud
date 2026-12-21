#!/usr/bin/env node
/** `joinbud-decorators typecheck [-p tsconfig.json]` */
import { typecheck } from './typecheck.ts';

const [command, ...args] = process.argv.slice(2);
if (command !== 'typecheck') {
  console.error('Usage: joinbud-decorators typecheck [-p tsconfig.json] [--tsc path]');
  process.exit(2);
}
const flag = (names: string[]) => {
  const i = args.findIndex((a) => names.includes(a));
  return i === -1 ? undefined : args[i + 1];
};
const result = typecheck({ project: flag(['-p', '--project']), tsc: flag(['--tsc']) });
if (result.output) console.log(result.output);
process.exit(result.exitCode);
