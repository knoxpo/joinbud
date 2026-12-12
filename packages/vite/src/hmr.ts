import { relative } from 'node:path';
import { type CompilerOptions, createCompilerHost } from '@joinbud/compiler';
import MagicString from 'magic-string';
import type { Plugin } from 'vite';

/** Attach compiler-derived descriptor IDs to Vite's development-only module data.
 * @param options - Native compiler selection and request limits.
 * @returns A serve-only plugin for explicit .joinbud.ts service definition modules. */
export function joinbudHotDescriptors(options: CompilerOptions = {}): Plugin {
  let root = '';
  const hosts = new Map<
    string,
    { host: ReturnType<typeof createCompilerHost>; generation: string }
  >();
  const revisions = new Map<string, number>();
  function close() {
    for (const { host } of hosts.values()) host.close();
    hosts.clear();
  }
  return {
    name: 'joinbud-hot-descriptors',
    apply: 'serve',
    enforce: 'pre',
    config() {
      return { define: { 'import.meta.env.JOINBUD_INSPECT': 'true' } };
    },
    configResolved(config) {
      root = config.root;
    },
    configureServer(server) {
      server.httpServer?.once('close', close);
    },
    async transform(source, id) {
      const file = id.split('?')[0];
      if (!file.endsWith('.joinbud.ts')) return;
      const sourceId = relative(root, file).replaceAll('\\', '/');
      if (sourceId.startsWith('../')) return;
      const name = this.environment.name;
      let session = hosts.get(name);
      if (!session) {
        const host = createCompilerHost(options);
        session = { host, generation: host.beginBuild() };
        hosts.set(name, session);
      }
      const revision = (revisions.get(id) ?? 0) + 1;
      revisions.set(id, revision);
      const result = await session.host.transform({
        source,
        sourceId,
        sourceRevision: revision,
        buildGeneration: session.generation,
        environment: name === 'client' ? 'client' : 'ssr',
      });
      const ids = Object.fromEntries(
        result.providers.map((p) => [p.key.slice(p.key.lastIndexOf('#') + 1), p.key]),
      );
      const mapped = new MagicString(source);
      mapped.prepend(
        `if(import.meta.hot)import.meta.hot.data.joinbudDescriptors=${JSON.stringify(ids)};\n`,
      );
      return {
        code: mapped.toString(),
        map: mapped.generateMap({ source: file, includeContent: true, hires: true }),
      };
    },
  };
}
