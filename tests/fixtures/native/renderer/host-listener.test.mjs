import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import {
  createReactiveScope,
  flushEffects,
  hostListener,
} from '../../../../packages/delta/dist/index.js';
import { installGlobals } from '../../../../packages/native-react/dist/dom.js';
import { mount, protocolVersion } from '../../../../packages/native-react/dist/index.js';

const { createElement: h } = createRequire(
  new URL('../../../../packages/native-react/package.json', import.meta.url),
)('react');

test("Delta's hostListener hears document and window events of a native app", async (t) => {
  const commits = new EventTarget();
  let commit;
  const root = mount(h('input', { onKeyDown() {} }), {
    onCommit(next) {
      commit = next;
      commits.dispatchEvent(new Event('commit'));
    },
    onError: (error) => assert.fail(error),
  });
  t.after(() => root.unmount());
  if (!commit) await once(commits, 'commit', { signal: AbortSignal.timeout(5_000) });
  // As the worker does before it loads the application.
  installGlobals(root.document);

  const seen = [];
  const scope = createReactiveScope();
  scope.run(() => {
    hostListener('document', 'keydown', (event) => seen.push(event.key));
    hostListener('window', 'resize', () => seen.push(`width ${window.innerWidth}`));
  });
  scope.activate();
  flushEffects(scope);

  const key = (name) =>
    root.dispatch({
      protocol: protocolVersion,
      kind: 'keydown',
      id: commit.children[0].id,
      revision: commit.revision,
      key: name,
    });
  const resize = (width) =>
    root.dispatch({ protocol: protocolVersion, kind: 'layout', rects: [], viewport: [width, 600] });
  await key('Escape');
  await resize(640);
  assert.deepEqual(seen, ['Escape', 'width 640']);

  // Nothing focused: the host sends ID 0.
  await root.dispatch({
    protocol: protocolVersion,
    kind: 'keydown',
    id: 0,
    revision: commit.revision,
    key: 'k',
    modifiers: { meta: true },
  });
  assert.deepEqual(seen.splice(2), ['k']);

  scope.dispose();
  await key('Enter');
  await resize(800);
  assert.deepEqual(seen, ['Escape', 'width 640']);
});
