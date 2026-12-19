import { expect, test } from 'bun:test';
import { parseMarkdown } from './markdown.js';

test('visual Markdown includes paragraphs, inline emphasis, and list semantics', () => {
  expect(parseMarkdown('Hello **bold** and _italic_.\n\n- First\n- Second\n\n3. Later')).toEqual([
    {
      tag: 'p',
      children: [
        'Hello ',
        { tag: 'strong', children: ['bold'] },
        ' and ',
        { tag: 'em', children: ['italic'] },
        '.',
      ],
    },
    {
      tag: 'ul',
      children: [
        { tag: 'li', children: ['First'] },
        { tag: 'li', children: ['Second'] },
      ],
    },
    { tag: 'ol', start: 3, children: [{ tag: 'li', children: ['Later'] }] },
  ]);
});

test('unsupported Markdown remains source, while escaped markup remains plain text', () => {
  for (const source of [
    '## Heading',
    'Heading\n--',
    '[Link](https://example.com)',
    '```ts\nfoo\n```',
    '<div>Text</div>',
    '&amp;',
    '- [ ] Task',
    '- One\n  - Nested',
  ]) {
    expect(parseMarkdown(source)).toBeUndefined();
  }
  expect(parseMarkdown('\\<div\\> & text')).toEqual([{ tag: 'p', children: ['<div> & text'] }]);
});
