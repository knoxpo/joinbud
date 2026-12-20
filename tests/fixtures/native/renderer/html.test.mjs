import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import {
  createPortal,
  mount,
  protocolVersion,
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

test('every HTML tag renders with its attributes and listened events', async (t) => {
  const { after, errors } = host(
    t,
    h(
      'main',
      null,
      h('h1', { id: 'title' }, 'Orders'),
      h('a', { href: 'https://example.com', className: 'link' }, 'Docs'),
      h('ul', null, h('li', { key: 1 }, 'One'), h('li', { key: 2 }, 'Two')),
      h('img', { src: 'logo.png', alt: 'Logo', width: 32 }),
      h('input', { type: 'checkbox', defaultChecked: true, onChange() {} }),
      h('textarea', { rows: 4, defaultValue: 'note' }),
      h('svg', { width: 10 }, h('text', null, 'x')),
      h('my-widget', { 'data-kind': 'custom' }),
    ),
  );
  const commit = await after(0);
  const [main] = commit.children;
  assert.deepEqual(
    main.children.map((node) => node.tag),
    ['h1', 'a', 'ul', 'img', 'input', 'textarea', 'svg', 'my-widget'],
  );
  const [h1, link, , image, checkbox, textarea, svg, custom] = main.children;
  assert.equal(h1.props.id, 'title');
  assert.equal(link.className, 'link');
  assert.equal(link.props.href, 'https://example.com');
  assert.deepEqual(image.props, { src: 'logo.png', alt: 'Logo', width: 32 });
  assert.deepEqual(checkbox.events, ['change']);
  assert.equal(checkbox.props.defaultChecked, true);
  assert.equal(textarea.props.lines, 4);
  assert.equal(svg.children[0].tag, 'svg-text');
  assert.equal(custom.props['data-kind'], 'custom');
  assert.deepEqual(errors, []);
});

test('text input events update the field and run onChange with target.value', async (t) => {
  const seen = [];
  function Form() {
    const [name, setName] = useState('');
    return h('input', {
      value: name,
      onChange: (event) => {
        seen.push(event.target.value);
        setName(event.target.value.toUpperCase());
      },
    });
  }
  const { root, after } = host(t, h(Form));
  const first = await after(0);
  const input = first.children[0];
  assert.equal(await root.dispatch(send(first, input, 'input', { value: 'ab' })), true);
  const next = await after(first.revision);
  assert.deepEqual(seen, ['ab']);
  assert.equal(next.children[0].value, 'AB');
});

test('an uncontrolled checkbox shows its new state without a handler', async (t) => {
  const { root, after } = host(t, h('input', { type: 'checkbox' }));
  const first = await after(0);
  assert.equal(
    await root.dispatch(send(first, first.children[0], 'change', { checked: true })),
    false,
  );
  const next = await after(first.revision);
  assert.equal(next.children[0].props.checked, true);
});

test('events bubble with capture, stopPropagation and currentTarget', async (t) => {
  const order = [];
  const { root, after } = host(
    t,
    h(
      'div',
      {
        onClickCapture: () => order.push('outer capture'),
        onClick: (event) => order.push(`outer ${event.currentTarget.tag}`),
      },
      h(
        'section',
        { onClick: (event) => order.push(`inner ${event.target.tag}`) },
        h('button', { type: 'button', onClick: () => order.push('button') }, 'Go'),
      ),
      h('span', { onClick: (event) => event.stopPropagation() }, 'stop'),
    ),
  );
  const commit = await after(0);
  const button = find(commit.children, (node) => node.tag === 'button');
  await root.dispatch(send(commit, button, 'click'));
  assert.deepEqual(order, ['outer capture', 'button', 'inner button', 'outer div']);
  order.length = 0;
  const span = find(commit.children, (node) => node.tag === 'span');
  await root.dispatch(send(commit, span, 'click'));
  assert.deepEqual(order, ['outer capture']);
});

test('forms submit on a submit button and on Enter, and preventDefault is honoured', async (t) => {
  const submitted = [];
  const { root, after } = host(
    t,
    h(
      'form',
      {
        onSubmit: (event) => {
          event.preventDefault();
          submitted.push(event.type);
        },
      },
      h('input', { name: 'q' }),
      h('button', null, 'Search'),
      h('button', { type: 'button' }, 'Cancel'),
    ),
  );
  const commit = await after(0);
  const [form] = commit.children;
  const [input, submit, cancel] = form.children;
  await root.dispatch(send(commit, submit, 'click'));
  await root.dispatch(send(commit, cancel, 'click'));
  await root.dispatch(send(commit, input, 'keydown', { key: 'Enter' }));
  await root.dispatch(send(commit, input, 'keydown', { key: 'a' }));
  assert.deepEqual(submitted, ['submit', 'submit']);
});

test('links ask the host to open their address unless the click is prevented', async (t) => {
  const { root, after, commands } = host(
    t,
    h(
      'nav',
      null,
      h('a', { href: 'https://example.com/docs' }, 'Docs'),
      h('a', { href: 'https://example.com/x', onClick: (event) => event.preventDefault() }, 'X'),
      h('a', { href: '#top' }, 'Top'),
    ),
  );
  const commit = await after(0);
  for (const link of commit.children[0].children) await root.dispatch(send(commit, link, 'click'));
  assert.deepEqual(commands, [
    {
      protocol: protocolVersion,
      kind: 'command',
      action: 'open-url',
      url: 'https://example.com/docs',
    },
  ]);
});

test('the DOM shim answers queries, layout, focus and media from host reports', async (t) => {
  const ref = createRef();
  const { root, after, commands } = host(
    t,
    h(
      'div',
      { id: 'app', className: 'shell dark' },
      h('input', { ref, className: 'field', 'data-test-id': 'name', defaultValue: 'Ada' }),
      h('p', null, 'Hello ', h('b', null, 'world')),
    ),
  );
  const commit = await after(0);
  const { document } = root;
  const app = document.getElementById('app');
  assert.equal(app.tagName, 'DIV');
  assert.equal(app.classList.contains('shell'), true);
  assert.equal(document.querySelector('#app > .field'), ref.current);
  assert.equal(document.querySelector('div input[data-test-id="name"]'), ref.current);
  assert.equal(ref.current.dataset.testId, 'name');
  assert.equal(ref.current.value, 'Ada');
  assert.equal(document.querySelector('p').textContent, 'Hello world');
  assert.equal(ref.current.closest('.shell'), app);
  assert.equal(app.contains(ref.current), true);

  const input = commit.children[0].children[0];
  await root.dispatch({
    protocol: protocolVersion,
    kind: 'layout',
    rects: [[input.id, 10, 20, 200, 30]],
    viewport: [800, 600],
  });
  assert.deepEqual(
    { ...ref.current.getBoundingClientRect() },
    { x: 10, y: 20, left: 10, top: 20, width: 200, height: 30, right: 210, bottom: 50 },
  );
  ref.current.focus();
  assert.deepEqual(commands.at(-1), {
    protocol: protocolVersion,
    kind: 'command',
    action: 'focus',
    id: input.id,
  });
  await root.dispatch(send(commit, input, 'focus'));
  assert.equal(document.activeElement, ref.current);
  assert.throws(
    () => document.createElement('div'),
    /document.createElement\('div'\) is not supported/,
  );
});

test('portals render as an overlay layer above the page', async (t) => {
  let document;
  function Modal() {
    return createPortal(h('div', { role: 'dialog' }, 'Saved'), document.body);
  }
  const events = new EventEmitter();
  const commits = [];
  const root = mount(null, {
    onCommit(commit) {
      commits.push(commit);
      events.emit('commit');
    },
    onError(error) {
      throw error;
    },
  });
  t.after(() => root.unmount());
  document = root.document;
  root.update(h('main', null, 'Page', h(Modal)));
  while (!commits.length) await once(events, 'commit', { signal: AbortSignal.timeout(5_000) });
  const commit = commits.at(-1);
  assert.deepEqual(
    commit.children.map((node) => node.tag),
    ['main', 'native-portal'],
  );
  assert.equal(commit.children[1].children[0].props.role, 'dialog');
});
