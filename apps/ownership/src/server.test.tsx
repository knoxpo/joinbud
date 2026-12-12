import { expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { Feature, probe } from './feature';

test('server reads per-render services without activation', () => {
  const a = probe(),
    b = probe();
  for (const log of [a, b]) {
    expect(renderToString(<Feature log={log} />).replaceAll('<!-- -->', '')).toContain('Count 1');
    expect(log.activated).toBe(0);
    expect(log.lazyActivated).toBe(0);
    expect(log.intermediateCalls).toBe(1);
  }
});
