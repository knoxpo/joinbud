import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

export const content = join(import.meta.dir, '../content');
export const hash = (text: string) => createHash('sha256').update(text).digest('hex');
export const figures = /\x60{3}mermaid\n([\s\S]+?)\n\x60{3}/g;
interface Renderer {
  initialize(options: Record<string, unknown>): void;
  render(id: string, source: string): Promise<{ svg: string }>;
}
if (import.meta.main) {
  const guide = await readFile(join(content, 'architecture.md'), 'utf8');
  const browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROME_PATH,
    headless: true,
  });
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ path: join(content, '../node_modules/mermaid/dist/mermaid.min.js') });
    const index: Record<string, string> = {};
    for (const [, source] of guide.matchAll(figures)) {
      const id = `figure-${hash(source).slice(0, 12)}`;
      const svg = await page.evaluate(
        async ({ id, source }) => {
          const renderer = (window as unknown as { mermaid: Renderer }).mermaid;
          renderer.initialize({
            startOnLoad: false,
            securityLevel: 'strict',
            deterministicIds: true,
            deterministicIDSeed: id,
            htmlLabels: false,
            theme: 'neutral',
          });
          const result = await renderer.render(id, source);
          return result.svg;
        },
        { id, source },
      );
      await writeFile(join(content, 'figures', `${id}.svg`), svg);
      index[id] = hash(svg);
    }
    await writeFile(join(content, 'figures/index.json'), `${JSON.stringify(index, null, 2)}\n`);
    console.log(`Rendered ${Object.keys(index).length} static diagrams`);
  } finally {
    await browser.close();
  }
}
