import { Console } from 'node:console';
import { createInterface } from 'node:readline';
import type { NativeEvent, NativeWorkerMessage } from '@joinbud/native-types';
import { createElement } from 'react';
import { mount, type NativeMount, protocolVersion } from './index.ts';

// Redirect application logging while preserving Node's console inspector hooks.
Object.assign(globalThis.console, new Console(process.stderr));
let root: NativeMount | undefined;
let closing = false;

function write(message: NativeWorkerMessage) {
  if (!closing) process.stdout.write(`${JSON.stringify(message)}\n`);
}

function fail(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  write({ protocol: protocolVersion, kind: 'error', message });
  console.error(error);
}

function shutdown() {
  if (closing) return;
  closing = true;
  try {
    root?.unmount();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
  // Finish queued frames before stopping work such as application-owned timers.
  process.stdout.end(() => process.exit(process.exitCode ?? 0));
}

process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EPIPE') {
    console.error(error);
    process.exitCode = 1;
  }
  shutdown();
  process.exit(process.exitCode ?? 0);
});

async function start() {
  // The application may log at module scope.
  const { default: App } = await import('joinbud:entry');
  const mounted = mount(createElement(App), { onCommit: write, onError: fail });
  root = mounted;
  const input = createInterface({ input: process.stdin });
  input.on('line', async (line) => {
    try {
      await mounted.dispatch(JSON.parse(line) as NativeEvent);
    } catch (error) {
      fail(error);
    }
  });
  input.on('close', shutdown);
}

void start().catch((error: unknown) => {
  fail(error);
  process.exitCode = 1;
  shutdown();
});
