import { createTransferWriter } from '@joinbud/ssr';
import { renderToReadableStream } from 'react-dom/server.edge';
import { hydrationModel, revision, Surface, schema } from './hydration';
export async function renderFixture(url: URL) {
  const variant = url.searchParams.get('variant') ?? 'react',
    generation = url.searchParams.get('g') ?? 'test';
  const writer = createTransferWriter(schema, generation);
  writer.capture('cart', revision, 7);
  const payload = writer.seal(['first', 'late']),
    model = hydrationModel(variant, generation, payload);
  const state = { model, hold: () => undefined, release() {}, complete() {} };
  const element = (
    <html lang="en">
      <head>
        <title>Selective hydration</title>
      </head>
      <body>
        <div id="host">
          <Surface state={state} />
        </div>
        <script id="payload" type="application/json">
          {payload}
        </script>
        <script type="module" src="/client.js"></script>
      </body>
    </html>
  );
  try {
    const html = await new Response(await renderToReadableStream(element)).text();
    return new Response(html, { headers: { 'content-type': 'text/html;charset=utf-8' } });
  } finally {
    model.dispose();
  }
}
