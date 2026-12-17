import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { markdownPath, type ReferencePage } from '../src/model';
import { site } from './llms';
import { docsDir } from './program';

/**
 * Give every documentation route its own HTML entry so static hosts serve deep links directly.
 * Each entry names its Markdown twin, and its canonical https address when the site's is known.
 */
const dist = join(docsDir, 'dist');
const { pages } = JSON.parse(await readFile(join(dist, 'reference.json'), 'utf8')) as {
  pages: ReferencePage[];
};
const shell = join(dist, 'index.html');
const html = await readFile(shell, 'utf8');
for (const page of pages) {
  const directory = join(dist, page.url);
  await mkdir(directory, { recursive: true });
  const links = [
    // The host serves a route from its folder, so the address that answers 200 ends in a slash.
    ...(site.startsWith('https://') ? [`<link rel="canonical" href="${site}${page.url}/" />`] : []),
    `<link rel="alternate" type="text/markdown" href="${site}${markdownPath(page.url)}" />`,
  ];
  await writeFile(
    join(directory, 'index.html'),
    html.replace('</head>', `${links.join('')}</head>`),
  );
}
await copyFile(shell, join(dist, '404.html'));
console.log(`Wrote static entries for ${pages.length} documentation routes.`);
