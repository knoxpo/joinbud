/// <reference types="@vitejs/plugin-rsc/types" />
import { bindRequestStream, createRequestScope, type RequestScope } from '@joinbud/ssr/server';
import { renderToReadableStream } from '@vitejs/plugin-rsc/rsc/server';
import { Editor } from './Editor';
import { readDocument, viewer } from './request-services';

function Document({ scope, revision }: { scope: RequestScope; revision: string }) {
  const record = readDocument(scope, revision);
  return (
    <main>
      <h1>Request document</h1>
      <Editor seed={record.seed} />
    </main>
  );
}
export default async function handler(request: Request): Promise<Response> {
  const url = new URL(request.url);
  // The private fixture admits one test principal. Its authentication gate applies to HTML and Flight.
  if (
    !request.headers
      .get('cookie')
      ?.split(';')
      .some((value) => value.trim() === 'rsc-test-user=sam')
  )
    return new Response('Forbidden', { status: 403 });
  const scope = createRequestScope(request.signal, [{ provide: viewer, useValue: 'sam' }]);
  const revision = url.searchParams.get('revision') ?? '1';
  if (!/^[1-9][0-9]{0,3}$/.test(revision)) {
    await scope.close();
    return new Response('Invalid revision', { status: 400 });
  }
  try {
    const flight = renderToReadableStream(<Document scope={scope} revision={revision} />, {
      signal: scope.signal,
    });
    if (url.pathname === '/document.rsc')
      return new Response(bindRequestStream(scope, flight), {
        headers: { 'content-type': 'text/x-component', 'cache-control': 'private, no-store' },
      });
    const ssr = await import.meta.viteRsc.loadModule<typeof import('./entry.ssr')>('ssr', 'index');
    return new Response(bindRequestStream(scope, await ssr.render(flight)), {
      headers: { 'content-type': 'text/html;charset=utf-8', 'cache-control': 'private, no-store' },
    });
  } catch (error) {
    await scope.close(error);
    throw error;
  }
}
