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
/** Mermaid `base` theme colors taken from the site's Fumadocs emerald palette. */
const palettes = {
  light: {
    darkMode: false,
    background: 'transparent',
    fontFamily: 'ui-sans-serif, system-ui, sans-serif',
    primaryColor: '#e3f5ef',
    primaryTextColor: '#1b4a40',
    primaryBorderColor: '#5fb8a3',
    secondaryColor: '#d4efe7',
    tertiaryColor: '#eef9f5',
    lineColor: '#4e8a7c',
    textColor: '#1b4a40',
    clusterBkg: '#eef9f5',
    clusterBorder: '#a3d6c8',
    edgeLabelBackground: '#f3fbf8',
    noteBkgColor: '#fdf6dc',
    noteTextColor: '#4a3b0a',
    noteBorderColor: '#d9c27a',
    actorBkg: '#e3f5ef',
    actorBorder: '#5fb8a3',
    actorTextColor: '#1b4a40',
    signalColor: '#1b4a40',
    signalTextColor: '#1b4a40',
  },
  dark: {
    darkMode: true,
    background: 'transparent',
    fontFamily: 'ui-sans-serif, system-ui, sans-serif',
    primaryColor: '#12262b',
    primaryTextColor: '#d4ede6',
    primaryBorderColor: '#3fbfa2',
    secondaryColor: '#173138',
    tertiaryColor: '#0f1d21',
    lineColor: '#6fb3a3',
    textColor: '#d4ede6',
    clusterBkg: '#0f1d21',
    clusterBorder: '#2a5a52',
    edgeLabelBackground: '#0f1d21',
    noteBkgColor: '#2a2614',
    noteTextColor: '#f2e6b8',
    noteBorderColor: '#7d6c2c',
    actorBkg: '#12262b',
    actorBorder: '#3fbfa2',
    actorTextColor: '#d4ede6',
    signalColor: '#d4ede6',
    signalTextColor: '#d4ede6',
  },
} as const;
interface Renderer {
  initialize(options: Record<string, unknown>): void;
  render(id: string, source: string): Promise<{ svg: string }>;
}
if (import.meta.main) {
  // Every guide can embed diagrams: the architecture gallery and the concept pages.
  const guides = [join(content, 'architecture.md')];
  for (const file of new Bun.Glob('docs/**/*.md').scanSync(content))
    guides.push(join(content, file));
  const browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROME_PATH,
    headless: true,
  });
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ path: join(content, '../node_modules/mermaid/dist/mermaid.min.js') });
    const index: Record<string, string> = {};
    for (const guide of await Promise.all(guides.sort().map((file) => readFile(file, 'utf8'))))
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
        for (const [theme, themeVariables] of Object.entries(palettes)) {
          const svg = await page.evaluate(
            async ({ id, source, heading, themeVariables }) => {
              const renderer = (window as unknown as { mermaid: Renderer }).mermaid;
              renderer.initialize({
                startOnLoad: false,
                securityLevel: 'strict',
                deterministicIds: true,
                deterministicIDSeed: id,
                htmlLabels: false,
                theme: 'base',
                themeVariables,
              });
              const result = await renderer.render(id, source);
              const doc = new DOMParser().parseFromString(result.svg, 'image/svg+xml');
              const svg = doc.documentElement;
              const title = doc.createElementNS('http://www.w3.org/2000/svg', 'title');
              title.id = `${id}-title`;
              title.textContent = heading;
              svg.prepend(title);
              svg.setAttribute('aria-labelledby', title.id);
              // Give the image its natural size so pages scale it down, never up.
              const [, , width, height] = (svg.getAttribute('viewBox') ?? '')
                .split(/\s+/)
                .map(Number);
              if (width && height) {
                svg.setAttribute('width', String(Math.ceil(width)));
                svg.setAttribute('height', String(Math.ceil(height)));
                svg.removeAttribute('style');
              }
              return new XMLSerializer().serializeToString(svg);
            },
            { id, source, heading, themeVariables },
          );
          const name = theme === 'light' ? id : `${id}.dark`;
          await writeFile(join(content, 'figures', `${name}.svg`), svg);
          index[name] = hash(svg);
        }
      }
    await writeFile(join(content, 'figures/index.json'), `${JSON.stringify(index, null, 2)}\n`);
    console.log(`Rendered ${Object.keys(index).length / 2} diagrams in light and dark`);
  } finally {
    await browser.close();
  }
}
