import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

export const content = join(import.meta.dir, '../content');
export const hash = (text: string) => createHash('sha256').update(text).digest('hex');
export const galleryAdditions = [
  'One route model and owner-scoped outlets',
  'Guarded navigation and cancelled drafts',
  'Guarded server data and matching hydration',
  'Shared native analysis for the editor and compiler',
] as const;
export const galleryCount = 14 + galleryAdditions.length;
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
      const heading = guide
        .slice(0, guide.indexOf(source))
        .trimEnd()
        .split('\n')
        .reverse()
        .find((line) => line.startsWith('## '))
        ?.slice(3);
      if (!heading) throw new Error('Missing accessible figure heading');
      const svg = await page.evaluate(
        async ({ id, source, heading }) => {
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
          const doc = new DOMParser().parseFromString(result.svg, 'image/svg+xml');
          const svg = doc.documentElement;
          const title = doc.createElementNS('http://www.w3.org/2000/svg', 'title');
          title.id = `${id}-title`;
          title.textContent = heading;
          svg.prepend(title);
          svg.setAttribute('aria-labelledby', title.id);
          return new XMLSerializer().serializeToString(svg);
        },
        { id, source, heading },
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
