import { execFile } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import type { Plugin } from 'vite';

const run = promisify(execFile);
const bun = process.versions.bun ? process.execPath : 'bun';
const docsDir = resolve(import.meta.dirname, '..');
const root = resolve(docsDir, '../..');
const guides = join(root, 'docs');
const content = join(docsDir, 'content');
const packages = join(root, 'packages');
const examples = join(docsDir, 'examples');

/** Under `vite` dev, regenerate reference.json when a guide or a package's TSDoc changes, rebuild
 * the edited package's declarations first, then reload open pages. Builds never use this. */
export function liveReference(): Plugin {
  return {
    name: 'joinbud-live-reference',
    apply: 'serve',
    configureServer(server) {
      const sources = readdirSync(packages, { withFileTypes: true })
        .filter((dir) => dir.isDirectory())
        .map((dir) => join(packages, dir.name, 'src'));
      server.watcher.add([guides, content, examples, ...sources]);
      const rebuild = new Set<string>();
      let dirty = false;
      let running = false;
      async function refresh() {
        running = true;
        while (dirty) {
          dirty = false;
          const builds = [...rebuild];
          rebuild.clear();
          try {
            for (const cwd of builds) await run(bun, ['run', 'build'], { cwd });
            await run(bun, ['scripts/generate.ts', '--live'], { cwd: docsDir });
            server.ws.send({ type: 'full-reload' });
          } catch (error) {
            server.config.logger.error(`Documentation refresh failed: ${error}`);
          }
        }
        running = false;
      }
      const changed = (file: string) => {
        if (file.startsWith(packages + sep)) {
          const [name, folder] = relative(packages, file).split(sep);
          if (folder !== 'src' || !file.endsWith('.ts') || file.endsWith('.test.ts')) return;
          rebuild.add(join(packages, name));
        } else if (
          !(file.startsWith(guides + sep) && file.endsWith('.md')) &&
          !file.startsWith(content + sep) &&
          !file.startsWith(examples + sep)
        )
          return;
        dirty = true;
        if (!running) void refresh();
      };
      server.watcher.on('change', changed).on('add', changed);
    },
  };
}
