import { RouteError } from './url.js';

/** Decode one bounded wire message, rejecting invalid UTF-8 before parsing JSON. */
export async function readJsonBody(message: Request | Response, limit: number): Promise<unknown> {
  if (!message.body) return undefined;
  const reader = message.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  const parts: string[] = [];
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new RouteError('message-too-large');
      }
      parts.push(decoder.decode(chunk.value, { stream: true }));
    }
    parts.push(decoder.decode());
    return JSON.parse(parts.join(''));
  } finally {
    reader.releaseLock();
  }
}
