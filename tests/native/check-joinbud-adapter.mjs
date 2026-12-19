import assert from 'node:assert/strict';

function label(node) {
  return (node.text ?? '') + node.children.map(label).join('');
}

function hasAction(node, name) {
  return (
    (node.clickable && label(node) === name) ||
    node.children.some((child) => hasAction(child, name))
  );
}

/** Check the actual desktop worker from a fixture installed from the staged tarballs. */
export async function checkJoinBudAdapter({ commit, click }) {
  async function rendered(expected, action) {
    let text;
    for (let attempt = 0; attempt < 12; attempt++) {
      const frame = await commit();
      text = frame.children.map(label).join(' ');
      if (
        expected.every((part) => text.includes(part)) &&
        (!action || frame.children.some((node) => hasAction(node, action)))
      ) {
        return frame;
      }
    }
    assert.fail(`Expected ${expected.join(', ')} in the native output. Last frame: ${text}`);
  }

  click(await rendered(['Orders overview', 'Saved quantity 0']), 'Open order');
  click(await rendered(['Order 42', 'Draft quantity 1']), 'Save order');
  click(await rendered(['Quantity must be at least 2'], 'Save order'), 'Add one');
  click(await rendered(['Draft quantity 2']), 'All orders');
  click(await rendered(['Order 42', 'Navigation denied']), 'Save order');
  click(await rendered(['Saved quantity 2'], 'Save order'), 'All orders');
  click(
    await rendered(['Orders overview', 'Navigation committed', 'Released drafts 1']),
    'Open order',
  );
  await rendered(['Order 42', 'Draft quantity 1', 'Saved quantity 2']);
}
