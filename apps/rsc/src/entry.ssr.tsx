import { createFromReadableStream, getClientEntryUrl } from '@vitejs/plugin-rsc/ssr';
import type { ReactNode } from 'react';
import { renderToReadableStream } from 'react-dom/server.edge';
export async function render(flight: ReadableStream<Uint8Array>) {
  const tree = await createFromReadableStream<ReactNode>(flight);
  return renderToReadableStream(
    <html lang="en">
      <head>
        <title>Joinbud RSC fixture</title>
      </head>
      <body>
        <div id="root">{tree}</div>
      </body>
    </html>,
    { bootstrapModules: [getClientEntryUrl()] },
  );
}
