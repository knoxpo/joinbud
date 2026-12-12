import { renderToString } from 'react-dom/server';
import { Baseline } from './Counter';

export function renderBaseline(template: string, initial: number): string {
  if (!Number.isSafeInteger(initial)) throw new RangeError('Expected an integer initial count');
  const marker = '<main id="root"></main>';
  if (!template.includes(marker)) throw new Error('Baseline template root is missing');
  return template.replace(
    marker,
    () =>
      `<main id="root" data-initial="${initial}">${renderToString(<Baseline initial={initial} />)}</main>`,
  );
}
