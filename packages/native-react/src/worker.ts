import { Console } from 'node:console';
import { createInterface } from 'node:readline';
import type { NativeEvent, NativeLayout, NativeWorkerMessage } from '@joinbud/native-types';
import { createElement, type ReactNode } from 'react';
import { installGlobals } from './dom.ts';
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
  // Mount first so `window` and `document` exist before application modules run.
  let rendered: ReactNode = null;
  const mounted = mount(rendered, { onCommit: write, onError: fail, onCommand: write });
  root = mounted;
  installGlobals(mounted.document);
  // An entry written for the browser may call createRoot(...).render(<App />) itself.
  (globalThis as { __joinbudNativeRender?: (element: ReactNode) => void }).__joinbudNativeRender = (
    element,
  ) => {
    rendered = element;
    mounted.update(element);
  };
  // The application may log at module scope.
  const { default: App } = await import('joinbud:entry');
  if (App) mounted.update(createElement(App));
  else if (rendered === null) throw new Error('The native entry needs a default component export');
  const input = createInterface({ input: process.stdin });
  input.on('line', async (line) => {
    try {
      await mounted.dispatch(JSON.parse(line) as NativeEvent | NativeLayout);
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
