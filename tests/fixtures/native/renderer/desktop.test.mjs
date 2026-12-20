import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import {
  mount,
  NativeWindow,
  openWindow,
  protocolVersion,
  useWindow,
  useWindows,
} from '../../../../packages/native-react/dist/index.js';

const rendererRequire = createRequire(
  new URL('../../../../packages/native-react/package.json', import.meta.url),
);
const { createElement: h, createRef, useState } = rendererRequire('react');

function host(t, element) {
  const events = new EventEmitter();
  const commits = [];
  const commands = [];
  const errors = [];
  const root = mount(element, {
    onCommit(commit) {
      commits.push(commit);
      events.emit('commit');
    },
    onError: (error) => errors.push(error),
    onCommand: (command) => commands.push(command),
  });
  t.after(() => root.unmount());
  return {
    root,
    commands,
    errors,
    async after(revision) {
      while (!commits.length || commits.at(-1).revision <= revision) {
        await once(events, 'commit', { signal: AbortSignal.timeout(5_000) });
      }
      return commits.at(-1);
    },
    latest: () => commits.at(-1),
  };
}

async function renderError(element) {
  const errors = [];
  const root = mount(element, { onCommit() {}, onError: (error) => errors.push(error) });
  await new Promise((resolve) => setTimeout(resolve, 50));
  root.unmount();
  return String(errors[0]);
}

function find(nodes, predicate) {
  for (const node of nodes) {
    if (predicate(node)) return node;
    const found = find(node.children ?? [], predicate);
    if (found) return found;
  }
}

const send = (commit, node, kind, extra = {}) => ({
  protocol: protocolVersion,
  kind,
  id: node.id,
  revision: commit.revision,
  ...extra,
});

test('windows commit as native-window elements and close through onClose', async (t) => {
  let seen;
  let toggle;
  function Body() {
    seen = useWindow();
    return h('p', null, 'inside');
  }
  function App() {
    const [open, setOpen] = useState(true);
    toggle = setOpen;
    return open
      ? h(
          NativeWindow,
          { title: 'Inspector', width: 320, tabbingId: 'tools', onClose: () => setOpen(false) },
          h(Body),
        )
      : h('p', null, 'closed');
  }
  const app = host(t, h(App));
  const first = await app.after(0);
  const window = find(first.children, (node) => node.tag === 'native-window');
  assert.deepEqual(
    { title: window.props.title, width: window.props.width, tabbingId: window.props.tabbingId },
    { title: 'Inspector', width: 320, tabbingId: 'tools' },
  );
  assert.ok(window.events.includes('close'));
  assert.equal(find(window.children, (node) => node.tag === 'p').children[0].text, 'inside');
  assert.equal(typeof seen?.close, 'function');
  // The OS close button runs onClose, which stops rendering the window.
  assert.equal(await app.root.dispatch(send(first, window, 'close')), true);
  const closed = await app.after(first.revision);
  assert.equal(
    find(closed.children, (node) => node.tag === 'native-window'),
    undefined,
  );
  toggle(true);
  const reopened = await app.after(closed.revision);
  assert.ok(find(reopened.children, (node) => node.tag === 'native-window'));
});

test('a window reports its size to onResize', async (t) => {
  const sizes = [];
  const app = host(
    t,
    h(NativeWindow, { onResize: (event) => sizes.push([event.width, event.height]) }),
  );
  const commit = await app.after(0);
  await app.root.dispatch(send(commit, commit.children[0], 'resize', { width: 400, height: 300 }));
  assert.deepEqual(sizes, [[400, 300]]);
});

test('openWindow renders in every mount until closed', async (t) => {
  let list;
  function Count() {
    list = useWindows();
    return h('p', null, `windows ${list.length}`);
  }
  const app = host(t, h(Count));
  const first = await app.after(0);
  const handle = openWindow(h('p', null, 'note'), { title: 'Note', height: 200 });
  const opened = await app.after(first.revision);
  const window = find(opened.children, (node) => node.tag === 'native-window');
  assert.equal(window.props.title, 'Note');
  assert.equal(list.length, 1);
  handle.setTitle('Renamed');
  const renamed = await app.after(opened.revision);
  assert.equal(
    find(renamed.children, (node) => node.tag === 'native-window').props.title,
    'Renamed',
  );
  handle.focus();
  assert.deepEqual(app.commands.at(-1), {
    protocol: protocolVersion,
    kind: 'command',
    action: 'focus',
    id: window.id,
  });
  // The OS close button closes an opened window.
  await app.root.dispatch(
    send(
      renamed,
      find(renamed.children, (node) => node.tag === 'native-window'),
      'close',
    ),
  );
  await handle.closed;
  const closed = await app.after(renamed.revision);
  assert.equal(
    find(closed.children, (node) => node.tag === 'native-window'),
    undefined,
  );
  assert.equal(list.length, 0);
});

test('a web view reports navigation, loads and messages, and posts to its page', async (t) => {
  const ref = createRef();
  const seen = [];
  const app = host(
    t,
    h('native-webview', {
      ref,
      src: 'https://docs.example.com',
      allowedOrigins: ['https://auth.example.com'],
      onNavigate: (event) => seen.push(['navigate', event.url, event.allowed]),
      onLoad: (event) => seen.push(['load', event.url]),
      onMessage: (event) => seen.push(['message', event.data, event.url]),
    }),
  );
  const commit = await app.after(0);
  const view = commit.children[0];
  assert.deepEqual(view.props, {
    src: 'https://docs.example.com',
    allowedOrigins: ['https://auth.example.com'],
  });
  assert.deepEqual([...view.events].sort(), ['load', 'message', 'navigate']);
  const url = 'https://docs.example.com/a';
  await app.root.dispatch(send(commit, view, 'navigate', { url, allowed: true }));
  await app.root.dispatch(send(commit, view, 'load', { url }));
  await app.root.dispatch(send(commit, view, 'message', { url, data: { ready: true } }));
  assert.deepEqual(seen, [
    ['navigate', url, true],
    ['load', url],
    ['message', { ready: true }, url],
  ]);
  ref.current.postMessage({ n: 1 });
  assert.deepEqual(app.commands.at(-1), {
    protocol: protocolVersion,
    kind: 'command',
    action: 'post-message',
    id: view.id,
    data: { n: 1 },
  });
  assert.match(await renderError(h('native-webview', {})), /src must be a string/);
});

test('native tabs and a sized split call their own callbacks', async (t) => {
  const calls = [];
  const tabs = [
    { id: 'a', title: 'One' },
    { id: 'b', title: 'Two', dirty: true },
  ];
  const app = host(
    t,
    h(
      'native-split',
      { sizes: [0.4, 0.6], onResize: (sizes) => calls.push(['resize', sizes]) },
      h('native-tabs', {
        tabs,
        activeId: 'a',
        onSelect: (id) => calls.push(['select', id]),
        onClose: (id) => calls.push(['close', id]),
        onReorder: (id, index) => calls.push(['reorder', id, index]),
      }),
      h('p', null, 'pane'),
    ),
  );
  const commit = await app.after(0);
  const split = commit.children[0];
  const strip = split.children[0];
  assert.deepEqual(strip.props.tabs, tabs);
  assert.equal(await app.root.dispatch(send(commit, strip, 'select', { rowId: 'b' })), true);
  assert.equal(await app.root.dispatch(send(commit, strip, 'close', { data: 'a' })), true);
  assert.equal(
    await app.root.dispatch(send(commit, strip, 'reorder', { rowId: 'b', index: 0 })),
    true,
  );
  // A tab that is not in the strip is ignored.
  assert.equal(await app.root.dispatch(send(commit, strip, 'select', { rowId: 'zzz' })), false);
  assert.equal(await app.root.dispatch(send(commit, split, 'resize', { data: [0.5, 0.5] })), true);
  assert.equal(await app.root.dispatch(send(commit, split, 'resize', { data: ['x'] })), false);
  assert.deepEqual(calls, [
    ['select', 'b'],
    ['close', 'a'],
    ['reorder', 'b', 0],
    ['resize', [0.5, 0.5]],
  ]);
  assert.match(await renderError(h('native-tabs', { tabs: [{ id: 1 }] })), /tabs must be an array/);
});
