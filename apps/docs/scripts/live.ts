import { execFile } from 'node:child_process';
import { join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import type { Plugin } from 'vite';
import { documentedPackages } from '../../../scripts/framework-packages';

const run = promisify(execFile);
const bun = process.versions.bun ? process.execPath : 'bun';
const docsDir = resolve(import.meta.dirname, '..');
const root = resolve(docsDir, '../..');
const guides = join(root, 'docs');
const content = join(docsDir, 'content');
const packages = join(root, 'packages');
const examples = join(docsDir, 'examples');

/** Under `vite` dev, regenerate the site's data when a guide or a package's TSDoc changes, rebuild
 * the edited package's declarations first, then reload open pages. Builds never use this. */
export function liveReference(): Plugin {
  return {
    name: 'joinbud-live-reference',
    apply: 'serve',
    configureServer(server) {
      const directories = [...documentedPackages(packages).values()];
      const sources = directories.map((directory) => join(directory, 'src'));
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
          const edited = directories.find((directory) =>
            file.startsWith(join(directory, 'src') + sep),
          );
          if (!edited || !file.endsWith('.ts') || file.endsWith('.test.ts')) return;
          rebuild.add(edited);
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
