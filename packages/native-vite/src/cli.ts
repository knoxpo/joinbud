#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { runNativeDesktop } from './index.ts';

const usage =
  'Usage: joinbud-native-vite <analyze|build|dev|run> [--config <file>] [--mode <mode>] [--json]';

try {
  const { positionals, values } = parseArgs({
    options: { config: { type: 'string' }, mode: { type: 'string' }, json: { type: 'boolean' } },
    allowPositionals: true,
  });
  const [command] = positionals;
  if (
    positionals.length !== 1 ||
    (command !== 'analyze' && command !== 'build' && command !== 'dev' && command !== 'run')
  ) {
    throw new Error(usage);
  }
  process.exitCode = await runNativeDesktop(command, {
    configFile: values.config,
    mode: values.mode,
    json: values.json,
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
