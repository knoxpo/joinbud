import type { Writable } from 'node:stream';
import type { ReactNode } from 'react';
import { renderToPipeableStream } from 'react-dom/server.node';
import type { RequestScope } from './server.js';

/** Stream React HTML to a Node writable and keep services alive through its actual finish or error.
 * @param scope - Inactive request root, explicitly shared with the rendering tree.
 * @param element - Prepared React tree.
 * @param destination - HTTP response or another writable carrying the renderer's bytes.
 * @param onError - Receives recoverable late-boundary errors from React.
 * @returns Completion after the destination finishes and owned loader cleanup settles.
 */
export function pipeRequest(
  scope: RequestScope,
  element: ReactNode,
  destination: Writable,
  onError?: (error: unknown) => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false,
      renderer: ReturnType<typeof renderToPipeableStream> | undefined;
    function detach() {
      scope.signal.removeEventListener('abort', onAbort);
      destination.off('finish', finish);
      destination.off('close', onClose);
      destination.off('error', fail);
    }
    function finish() {
      if (settled) return;
      settled = true;
      detach();
      scope.close().then(resolve, reject);
    }
    function fail(reason: unknown) {
      if (settled) return;
      settled = true;
      detach();
      renderer?.abort(reason);
      if (!destination.destroyed) destination.destroy();
      scope.close(reason).then(() => reject(reason), reject);
    }
    function onAbort() {
      fail(scope.signal.reason);
    }
    function onClose() {
      if (destination.writableFinished) finish();
      else fail(new Error('Response closed before finish'));
    }
    destination.once('finish', finish);
    destination.once('close', onClose);
    destination.once('error', fail);
    if (scope.signal.aborted) {
      onAbort();
      return;
    }
    if (destination.destroyed) {
      onClose();
      return;
    }
    scope.signal.addEventListener('abort', onAbort, { once: true });
    try {
      renderer = renderToPipeableStream(element, {
        onShellReady() {
          if (!settled) renderer?.pipe(destination);
        },
        onShellError: fail,
        // Without a caller handler React logs late boundary errors itself.
        ...(onError && {
          onError(error: unknown) {
            onError(error);
          },
        }),
      });
    } catch (error) {
      fail(error);
    }
  });
}
