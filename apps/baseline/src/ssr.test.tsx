import { expect, test } from 'bun:test';
import { renderBaseline } from './server';

test('server renders both counters from isolated initial values', async () => {
  const template = await Bun.file(new URL('../index.html', import.meta.url)).text();
  for (const value of [41, -12]) {
    const html = renderBaseline(template, value).replaceAll('<!-- -->', '');
    expect(html).toContain(`Local count ${value}`);
    expect(html).toContain(`Store count ${value}`);
  }
  expect(() => renderBaseline(template, Number.NaN)).toThrow(RangeError);
});
