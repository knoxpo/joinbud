import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ReferencePage } from '../src/model';
import { docsDir } from './program';

/** Give every documentation route its own HTML entry so static hosts serve deep links directly. */
const dist = join(docsDir, 'dist');
const { pages } = JSON.parse(await readFile(join(dist, 'reference.json'), 'utf8')) as {
  pages: ReferencePage[];
};
const shell = join(dist, 'index.html');
for (const page of pages) {
  const directory = join(dist, page.url);
  await mkdir(directory, { recursive: true });
  await copyFile(shell, join(directory, 'index.html'));
}
await copyFile(shell, join(dist, '404.html'));
console.log(`Wrote static entries for ${pages.length} documentation routes.`);
