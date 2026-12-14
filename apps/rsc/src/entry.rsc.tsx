/// <reference types="@vitejs/plugin-rsc/types" />
import { bindRequestStream, createRequestScope, type RequestScope } from '@joinbud/ssr/server';
import { renderToReadableStream } from '@vitejs/plugin-rsc/rsc/server';
import { Editor } from './Editor';
import { liveValues, readDocument, viewer } from './request-services';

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
  if (url.pathname === '/leak.rsc') return leak(scope, url.searchParams.get('kind'));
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

// Passing a live signal or request service to a Client Component is a boundary error, not data.
const Leaky = Editor as unknown as (props: { seed: string; live: unknown }) => null;
async function leak(scope: RequestScope, kind: string | null): Promise<Response> {
  const values = liveValues(scope);
  const errors: string[] = [];
  try {
    if (kind !== 'signal' && kind !== 'service') return new Response(null, { status: 404 });
    const flight = renderToReadableStream(<Leaky seed="leak" live={values[kind]} />, {
      signal: scope.signal,
      onError: (error: unknown) => {
        errors.push(error instanceof Error ? error.message : String(error));
      },
    });
    const body = await new Response(flight).text();
    if (!errors.length) return new Response(body, { status: 200 });
    return new Response(errors.join('\n'), { status: 500 });
  } finally {
    await scope.close();
  }
}
