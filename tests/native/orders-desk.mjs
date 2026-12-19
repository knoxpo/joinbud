import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const columns = ['Order', 'Customer', 'Status', 'Total'];
const milestones = ['Received', 'Packed', 'Shipped', 'Delivered'];
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function descendant(node, predicate) {
  if (predicate(node)) return node;
  for (const child of node.children) {
    const match = descendant(child, predicate);
    if (match) return match;
  }
}

function label(node) {
  return (node.text ?? '') + node.children.map(label).join('');
}

function byLabel(node, accessibilityLabel) {
  const match = descendant(node, (child) => child.accessibilityLabel === accessibilityLabel);
  assert(match, `Missing accessible element ${accessibilityLabel}`);
  return match;
}

/** Exercise the hybrid two-pane fixture built from verified, installed native tarballs. */
export async function verifyOrdersDeskWorker({ cwd, env }) {
  const output = join(cwd, '.joinbud', 'native');
  async function readJson(path) {
    return JSON.parse(await readFile(path, 'utf8'));
  }
  const { generation } = await readJson(join(output, 'current.json'));
  const directory = join(output, generation);
  const manifest = await readJson(join(directory, 'manifest.json'));
  assert.equal(manifest.profile, 'hybrid');
  assert.equal(manifest.platform, `${process.platform}-${process.arch}`);
  assert.equal(manifest.renderer.name, 'gpui');
  assert.equal(manifest.rust.export, 'subtotal');
  assert(
    !manifest.javascript.packages.some(({ name }) =>
      [
        'react-dom',
        '@joinbud/native-joinbud',
        '@joinbud/router',
        '@joinbud/di',
        '@joinbud/signals',
        '@joinbud/forms',
      ].includes(name),
    ),
    'Standalone orders desk contains optional adapter or web runtime packages',
  );

  const calculator = join(directory, manifest.rust.calculator);
  const worker = spawn('node', [join(directory, manifest.javascript.worker), calculator], {
    cwd,
    env,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const exited = once(worker, 'close');
  const input = createInterface({ input: worker.stdout });
  const commits = input[Symbol.asyncIterator]();
  const deadline = setTimeout(() => worker.kill(), 15_000);

  let lastRevision = 0;
  async function commit() {
    const item = await commits.next();
    assert(!item.done, `Orders worker exited after revision ${lastRevision}`);
    const frame = JSON.parse(item.value);
    assert.equal(frame.kind, 'commit', frame.message);
    assert.equal(frame.protocol, 1);
    assert(frame.revision > lastRevision, 'Worker revision did not advance');
    lastRevision = frame.revision;
    return frame;
  }

  function send(frame, node, event) {
    worker.stdin.write(
      `${JSON.stringify({ protocol: 1, id: node.id, revision: frame.revision, ...event })}\n`,
    );
  }

  function panes(frame, expectedRows, expectedFilter, theme = 'light') {
    const [surface] = frame.children;
    assert.equal(frame.children.length, 1);
    assert.equal(surface.tag, 'native-surface');
    assert.equal(surface.theme, theme);
    const [header, split] = surface.children;
    assert.equal(label(header.children[0]), 'Orders');
    assert.equal(split.tag, 'native-split');
    assert.equal(split.children.length, 2);
    const [list, detail] = split.children;
    const table = byLabel(list, 'Orders table');
    const filter = byLabel(list, 'Filter orders');
    assert.equal(filter.tag, 'native-filter');
    assert.equal(filter.value, expectedFilter);
    assert.equal(table.tag, 'native-table');
    assert.deepEqual(table.columns, columns);
    assert.equal(table.rows.length, expectedRows);
    assert.equal(table.children.length, 0);
    assert.equal(
      label(list),
      `${expectedRows.toLocaleString('en-US')} ${expectedRows === 1 ? 'order' : 'orders'}`,
    );
    return { table, filter, detail, header };
  }

  function order(state, id, customer, status, quantity, unitPriceCents) {
    const { table, detail } = state;
    const result = spawnSync(calculator, [String(quantity), String(unitPriceCents)], {
      cwd,
      env,
      encoding: 'utf8',
      timeout: 5_000,
    });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stderr);
    const rustTotal = Number(result.stdout.trim());
    assert.equal(rustTotal, quantity * unitPriceCents);
    const total = money.format(rustTotal / 100);
    assert.equal(table.selectedId, id);
    assert.deepEqual(table.rows.find((row) => row.id === id)?.cells, [id, customer, status, total]);
    const details = label(detail);
    for (const value of [id, customer, status, total]) assert(details.includes(value), details);
    const timeline = byLabel(detail, 'Order status timeline');
    assert.equal(timeline.tag, 'native-timeline');
    assert.deepEqual(
      timeline.steps.map(({ label }) => label),
      milestones,
    );
    assert.deepEqual(
      timeline.steps.map(({ complete }) => complete),
      milestones.map((_, index) => index <= milestones.indexOf(status)),
    );
  }

  try {
    const first = await commit();
    const initial = panes(first, 12_000, '');
    assert.equal(new Set(initial.table.rows.map(({ id }) => id)).size, 12_000);
    assert.equal(initial.table.rows.at(-1).id, 'JB-12000');
    order(initial, 'JB-00001', 'Aurora Supply', 'Received', 1, 1_250);

    send(first, initial.table, { kind: 'select', rowId: 'JB-00002' });
    const selectedFrame = await commit();
    const selected = panes(selectedFrame, 12_000, '');
    order(selected, 'JB-00002', 'Riverbend Goods', 'Packed', 2, 1_375);

    send(selectedFrame, selected.filter, { kind: 'input', value: ' JB-0000 ' });
    const keptFrame = await commit();
    const kept = panes(keptFrame, 9, ' JB-0000 ');
    assert.equal(kept.table.selectedId, 'JB-00002');

    send(keptFrame, kept.filter, { kind: 'input', value: 'jb-08427' });
    const uniqueFrame = await commit();
    const unique = panes(uniqueFrame, 1, 'jb-08427');
    order(unique, 'JB-08427', 'Meridian Labs', 'Shipped', 3, 1_500);

    const theme = byLabel(unique.header, 'Switch to dark mode');
    assert.equal(label(theme), 'Dark mode');
    send(uniqueFrame, theme, { kind: 'click' });
    const darkFrame = await commit();
    const dark = panes(darkFrame, 1, 'jb-08427', 'dark');
    assert.equal(dark.table.selectedId, 'JB-08427');
    assert.equal(label(byLabel(dark.header, 'Switch to light mode')), 'Light mode');

    send(darkFrame, dark.filter, { kind: 'input', value: '' });
    const clearedFrame = await commit();
    const cleared = panes(clearedFrame, 12_000, '', 'dark');
    assert.equal(cleared.table.selectedId, 'JB-08427');

    send(clearedFrame, cleared.filter, { kind: 'input', value: 'invalid order id' });
    const empty = panes(await commit(), 0, 'invalid order id', 'dark');
    assert.equal(empty.table.selectedId, undefined);
    assert.equal(label(empty.detail), 'No matching orders');
    assert.equal(
      descendant(empty.detail, (node) => node.tag === 'native-timeline'),
      undefined,
    );
  } finally {
    worker.stdin.end();
    input.close();
    await exited;
    clearTimeout(deadline);
  }
  assert.equal(worker.exitCode, 0, 'Orders worker failed to unmount');
  console.log(
    'The packed orders desk verified 12,000 rows, filtering, selection, timeline, theme and Rust totals.',
  );
}
