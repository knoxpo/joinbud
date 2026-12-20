import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, type InlineConfig } from 'vite';

export const project = fileURLToPath(new URL('../', import.meta.url));
export const app = join(project, 'apps/baseline');

export function digest(content: string | Uint8Array): string {
  return createHash('sha256').update(content).digest('hex');
}

export async function startFixture() {
  const scratch = join(app, '.cache');
  await mkdir(scratch, { recursive: true });
  const run = await mkdtemp(join(scratch, 'browser-'));
  try {
    const client = join(run, 'client');
    const server = join(run, 'server');
    const opts: InlineConfig = {
      root: app,
      configFile: join(app, 'vite.config.ts'),
      mode: 'production',
      logLevel: 'warn',
    };
    await build({ ...opts, build: { outDir: client } });
    await build({ ...opts, build: { outDir: server, ssr: join(app, 'src/server.tsx') } });

    const template = await readFile(join(client, 'index.html'), 'utf8');
    const { renderBaseline }: typeof import('../apps/baseline/src/server') = await import(
      pathToFileURL(join(server, 'server.js')).href
    );
    const assets = new Map<string, ReturnType<typeof Bun.file>>();
    const clientAssets = [];
    for (const path of (await readdir(client, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .sort()) {
      const url = `/${relative(client, path).replaceAll('\\', '/')}`;
      const content = await readFile(path);
      if (
        content.subarray(0, 4).equals(Buffer.from([0, 97, 115, 109])) ||
        /\.wasm$|wasm_exec(?:_node)?\.js$/i.test(url)
      ) {
        throw new Error(`Unexpected native compute asset in the baseline build: ${url}`);
      }
      if (url !== '/index.html') assets.set(url, Bun.file(path));
      clientAssets.push({ url, bytes: content.length, sha256: digest(content) });
    }
    const http = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === '/')
          return new Response(template, { headers: { 'content-type': 'text/html' } });
        if (url.pathname === '/ssr') {
          const value = Number(url.searchParams.get('initial'));
          if (!Number.isSafeInteger(value))
            return new Response('Invalid initial count', { status: 400 });
          return new Response(renderBaseline(template, value), {
            headers: { 'content-type': 'text/html' },
          });
        }
        if (url.pathname === '/favicon.ico') return new Response(null, { status: 204 });
        const asset = assets.get(url.pathname);
        return asset ? new Response(asset) : new Response('Missing asset', { status: 404 });
      },
    });
    return {
      origin: http.url.origin,
      clientAssets,
      async close() {
        await http.stop(true);
        await rm(run, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await rm(run, { recursive: true, force: true });
    throw error;
  }
}
