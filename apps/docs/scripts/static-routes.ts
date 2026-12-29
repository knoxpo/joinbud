import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { markdownPath, pageFile, type ReferencePage } from '../src/model';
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
    // Its content, requested with the scripts instead of after them.
    `<link rel="preload" as="fetch" crossorigin href="${process.env.DOCS_BASE ?? '/'}${pageFile(page.url)}" />`,
    `<link rel="alternate" type="text/markdown" href="${site}${markdownPath(page.url)}" />`,
  ];
  await writeFile(
    join(directory, 'index.html'),
    html.replace('</head>', `${links.join('')}</head>`),
  );
}
// Scripts, styles and drawings that pages load as they need them, for the installed app to save.
const files = await Promise.all(
  ['assets', 'figures'].map(async (folder) =>
    (await readdir(join(dist, folder))).map((name) => `./${folder}/${name}`),
  ),
);
await writeFile(join(dist, 'offline.json'), JSON.stringify(files.flat()));
await copyFile(shell, join(dist, '404.html'));
console.log(`Wrote static entries for ${pages.length} documentation routes.`);
