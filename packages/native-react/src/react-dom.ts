// What a JoinBud Native app gets when it imports `react-dom`: portals and flushSync work; the
// browser-only APIs throw a clear error instead of touching a DOM that does not exist.
import type { ReactNode } from 'react';
import { NotSupportedError } from './dom.ts';
import { createPortal, flushSync } from './index.ts';

export { createPortal, flushSync };

/** React DOM's version string, for libraries that check it. */
export const version = '19.3.1';

/** Not available: JoinBud Native mounts the app's root component itself.
 * @returns Never. */
export function render(): never {
  throw new NotSupportedError('ReactDOM.render');
}

/** Not available: there is no HTML document to hydrate.
 * @returns Never. */
export function hydrate(): never {
  throw new NotSupportedError('ReactDOM.hydrate');
}

/** Not available in JoinBud Native.
 * @returns Never. */
export function findDOMNode(): never {
  throw new NotSupportedError('ReactDOM.findDOMNode');
}

/** Ignore: resource hints have no meaning in a desktop window. */
export function preload() {}
/** Ignore: resource hints have no meaning in a desktop window. */
export function preconnect() {}
/** Ignore: resource hints have no meaning in a desktop window. */
export function prefetchDNS() {}

/** Hand a root element to the native worker. The worker renders the app's default export;
 * this lets an entry written as `createRoot(el).render(<App />)` work unchanged.
 * @param _container - Ignored; the window is the container.
 * @returns A root whose `render` replaces what the window shows. */
export function createRoot(_container?: unknown) {
  const host = globalThis as { __joinbudNativeRender?: (element: ReactNode) => void };
  return {
    render(element: ReactNode) {
      if (!host.__joinbudNativeRender)
        throw new NotSupportedError('createRoot outside the native worker');
      host.__joinbudNativeRender(element);
    },
    unmount() {},
  };
}

/** Same as {@link createRoot}: there is no server HTML to hydrate.
 * @param container - Ignored.
 * @param element - What to render.
 * @returns The root. */
export function hydrateRoot(container: unknown, element: ReactNode) {
  const root = createRoot(container);
  root.render(element);
  return root;
}

export default { createPortal, flushSync, version, render, hydrate, findDOMNode, createRoot };
