/** Inspect saved compiler inputs, source edits and retained descriptors before a Vite build. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  type CompilerTransform,
  createCompilerHost,
  type ProviderDecision,
  type RouteGeneration,
  type SourceEdit,
} from '@joinbud/compiler';
import { useRenderValue } from '@joinbud/react';
import { captureSignalReads, type ReadCapture, signal } from '@joinbud/signals';
import { type JoinbudOptions, joinbud } from '@joinbud/vite';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';

const fixture = resolve(import.meta.dir, '../../compiled-routes');
const options: JoinbudOptions = { routes: true, transforms: true };
assert.equal(joinbud(options).name, 'joinbud');
const host = createCompilerHost();
const buildGeneration = host.beginBuild();
try {
  const saved: RouteGeneration = await host.generateRoutes(fixture, buildGeneration);
  assert(saved.watch.includes('explicit.mts'));
  assert.match(saved.revision, /^[0-9a-f]{64}$/);
  const result: CompilerTransform = await host.transform({
    sourceId: 'shared.ts',
    source: readFileSync(resolve(fixture, 'shared.ts'), 'utf8'),
    environment: 'ssr',
    sourceRevision: 1,
    buildGeneration,
  });
  const dead: ProviderDecision | undefined = result.providers.find(
    (p) => p.action === 'pure-descriptor',
  );
  assert.equal(dead?.key, 'shared.ts#removable');
  assert(dead.reason.includes('private'));
  const edit: SourceEdit | undefined = result.edits.find((e) => e.start === e.end);
  assert(edit?.text.includes('PURE'));
} finally {
  host.close();
}
const count = signal(3);
const capture: ReadCapture<number> = captureSignalReads(() => count());
let notified = 0;
const off = capture.subscribe(() => notified++);
count.set(4);
off();
assert.equal(capture.value, 3);
assert.equal(capture.isCurrent(), false);
assert.equal(notified, 1);
function View() {
  return useRenderValue(() => String(count()));
}
assert.equal(renderToString(createElement(View)), '4');
