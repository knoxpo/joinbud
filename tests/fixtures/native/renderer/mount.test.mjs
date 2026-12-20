import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { mount, protocolVersion } from '../../../../packages/native-react/dist/index.js';

const rendererRequire = createRequire(
  new URL('../../../../packages/native-react/package.json', import.meta.url),
);
const { createElement: h, createRef, useEffect, useState } = rendererRequire('react');

function host(t, component) {
  const events = new EventEmitter();
  const commits = [];
  const errors = [];
  const root = mount(component, {
    onCommit(commit) {
      commits.push(commit);
      events.emit('commit');
    },
    onError(error) {
      errors.push(error);
    },
  });
  t.after(() => root.unmount());
  return {
    root,
    commits,
    errors,
    async after(revision) {
      while (!commits.length || commits.at(-1).revision <= revision) {
        await once(events, 'commit', { signal: AbortSignal.timeout(5_000) });
      }
      return commits.at(-1);
    },
  };
}

function click(commit, node) {
  return { protocol: protocolVersion, kind: 'click', id: node.id, revision: commit.revision };
}

function label(node) {
  return node.text ?? node.children.map(label).join('');
}

function Row({ name, hostRef, cleanup }) {
  const [count, setCount] = useState(0);
  useEffect(() => () => cleanup.push(name), [cleanup, name]);
  return h(
    'button',
    {
      className: 'font-semibold',
      ref: hostRef,
      onClick: () => {
        setCount((n) => n + 1);
        setCount((n) => n + 1);
      },
    },
    `${name} ${count}`,
  );
}

function Counter({ name, disabled = false }) {
  const [count, setCount] = useState(0);
  return h('button', { disabled, onClick: () => setCount(count + 1) }, `${name} ${count}`);
}

test('native clicks batch React updates and keyed reorders preserve IDs, refs, and state', async (t) => {
  const ref = createRef();
  const cleanup = [];
  const list = (names) =>
    h(
      'div',
      null,
      names.map((name) =>
        h(Row, { key: name, name, cleanup, hostRef: name === 'A' ? ref : undefined }),
      ),
    );
  const { root, after, errors } = host(t, list(['A', 'B']));
  const initial = await after(0);
  assert.equal(initial.protocol, 2);
  const [a, b] = initial.children[0].children;
  assert.equal(a.className, 'font-semibold');
  assert.equal(label(a), 'A 0');
  assert.equal(ref.current.id, a.id);
  assert.equal(ref.current.tag, 'button');
  const stableRef = ref.current;
  assert.equal(await root.dispatch(click(initial, a)), true);

  const incremented = await after(initial.revision);
  assert.equal(incremented.revision, initial.revision + 1);
  assert.equal(label(incremented.children[0].children[0]), 'A 2');
  root.update(list(['B', 'A']));
  const reordered = await after(incremented.revision);
  assert.deepEqual(
    reordered.children[0].children.map((node) => [node.id, label(node)]),
    [
      [b.id, 'B 0'],
      [a.id, 'A 2'],
    ],
  );
  assert.equal(ref.current, stableRef);
  assert.equal(await root.dispatch(click(initial, a)), false);
  assert.deepEqual(cleanup, []);

  root.unmount();
  assert.equal(ref.current, null);
  assert.deepEqual(cleanup.sort(), ['A', 'B']);
  assert.deepEqual(errors, []);
});

test('mounts keep revisions and click handlers isolated', async (t) => {
  const left = host(t, h(Counter, { name: 'Left' }));
  const right = host(t, h(Counter, { name: 'Right', disabled: true }));
  const [l, r] = await Promise.all([left.after(0), right.after(0)]);
  assert.equal(l.revision, 1);
  assert.equal(r.revision, 1);
  assert.equal(l.children[0].id, r.children[0].id);
  assert.equal(r.children[0].clickable, false);
  assert.equal(await right.root.dispatch(click(r, r.children[0])), false);
  await assert.rejects(
    right.root.dispatch({ ...click(r, r.children[0]), protocol: 1 }),
    /Expected JoinBud Native protocol 2/,
  );
  assert.equal(await left.root.dispatch(click(l, l.children[0])), true);
  const updated = await left.after(l.revision);
  assert.equal(label(updated.children[0]), 'Left 1');
  assert.equal(await left.root.dispatch(click(updated, updated.children[0])), true);
  assert.equal(label((await left.after(updated.revision)).children[0]), 'Left 2');
  assert.equal(label(right.commits.at(-1).children[0]), 'Right 0');
  assert.deepEqual([...left.errors, ...right.errors], []);
});
