import { files } from './files.json';

const allowed = new Map(Object.entries(files));
const server = Bun.serve({
  hostname: process.env.HOST ?? '127.0.0.1',
  port: Number(process.env.PORT ?? 3000),
  fetch(request) {
    if (request.method !== 'GET' && request.method !== 'HEAD')
      return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } });
    const pathname = new URL(request.url).pathname;
    let match = allowed.get(pathname);
    if (!match && request.headers.get('accept')?.includes('text/html')) match = allowed.get('/');
    if (!match) return new Response('Not found', { status: 404 });
    const file = Bun.file(new URL(match, import.meta.url));
    return new Response(request.method === 'HEAD' ? null : file, {
      headers: { 'content-type': file.type || 'application/octet-stream' },
    });
  },
});
console.log(`Listening on ${server.url}`);
