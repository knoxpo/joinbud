/** Drive the native compiler from a custom build, and see how compiled components read signals. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createCompilerHost } from '@joinbud/compiler';
import { useRenderValue } from '@joinbud/react';
import { captureSignalReads, signal } from '@joinbud/signals';
import { type JoinbudOptions, joinbud } from '@joinbud/vite';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';

// #region host
// A custom build step: the same calls the Vite plugin makes for you.
async function compileApp(appDir: string) {
  const host = createCompilerHost(); // one persistent native process per build
  const build = host.beginBuild(); // later work for an older build is rejected
  try {
    // Writes .joinbud/routes.ts from joinbud.routes.json.
    const routes = await host.generateRoutes(appDir, build);

    // Transforms one module for one environment.
    const shared = await host.transform({
      sourceId: 'shared.ts',
      source: readFileSync(resolve(appDir, 'shared.ts'), 'utf8'),
      environment: 'ssr',
      sourceRevision: 1,
      buildGeneration: build,
    });
    return { routes, shared };
  } finally {
    host.close();
  }
}

const { routes, shared } = await compileApp(resolve(import.meta.dir, '../../compiled-routes'));
console.log(routes.revision); // SHA-256 of the route inputs
console.log(routes.watch); // files to watch for regeneration
// #endregion

// #region providers
// Each top-level token, service or computed gets a decision. 'pure-descriptor' means
// creating it runs nothing, so the bundler may drop it when no retained code refers to it.
// 'retain' means its arguments may have effects.
for (const decision of shared.providers) {
  console.log(decision.key, decision.action, decision.reason);
}
// The edits mark those allocations with a /* @__PURE__ */ annotation.
const annotations = shared.edits.filter((edit) => edit.text.includes('PURE'));
// #endregion

// #region render-value
// In a 'use joinbud' component, the returned JSX reads signals directly.
// The compiler lowers each read to useRenderValue, which you can also write by hand:
const itemCount = signal(3);

function CartBadge() {
  // Re-renders when a signal read inside the callback changes.
  return createElement(
    'span',
    null,
    useRenderValue(() => `${itemCount()} items`),
  );
}
// #endregion

// #region capture
// useRenderValue is built on captureSignalReads: evaluate once, remember what was
// read, and subscribe only if the result is kept (in React, after commit).
const capture = captureSignalReads(() => itemCount() * 2);
console.log(capture.value); // 6

const release = capture.subscribe(() => console.log('stale: evaluate again'));
itemCount.set(4); // logs "stale: evaluate again"
capture.isCurrent(); // false: a dependency changed since the evaluation
release();
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
const options: JoinbudOptions = { routes: true, transforms: true };
assert.equal(joinbud(options).name, 'joinbud');
assert(routes.watch.includes('explicit.mts'));
assert.match(routes.revision, /^[0-9a-f]{64}$/);
const decisions = Object.fromEntries(shared.providers.map((p) => [p.key, p.action]));
assert.equal(decisions['shared.ts#removable'], 'pure-descriptor');
assert.equal(decisions['shared.ts#observed'], 'retain');
const dead = shared.providers.find((p) => p.key === 'shared.ts#removable');
assert(dead?.reason.includes('inert'));
assert(annotations.some((edit) => edit.start === edit.end));
assert.equal(capture.value, 6);
assert.equal(capture.isCurrent(), false);
let notified = 0;
const verifyCapture = captureSignalReads(() => itemCount());
const off = verifyCapture.subscribe(() => notified++);
itemCount.set(5);
off();
assert.equal(notified, 1);
assert.equal(renderToString(createElement(CartBadge)), '<span>5 items</span>');
