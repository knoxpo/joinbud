import { type AnyFunction, decoratorsOf, defineDecorator } from '@joinbud/decorators';

const pattern = Symbol('path');

/**
 * Records a URL pattern on a function, such as a handler or a loader. It is metadata only: read
 * it with {@link pathOf} where routes or server handlers are assembled.
 * @typeParam F - The decorated function's type, inferred.
 * @param value - The pattern, for example `/users/:id`.
 * @returns The decorator.
 */
export function path<F extends AnyFunction>(value: string) {
  if (typeof value !== 'string' || !value.startsWith('/'))
    throw new TypeError(`A path must start with "/": ${String(value)}`);
  return defineDecorator<F>('path', (_fn, context) => {
    context.metadata[pattern] = value;
    return undefined;
  });
}

/**
 * The pattern given to `@path`.
 * @param fn - Any function.
 * @returns The pattern, or `undefined` when the function has none.
 */
export function pathOf(fn: (...args: never[]) => unknown): string | undefined {
  return decoratorsOf(fn as never)?.metadata[pattern] as string | undefined;
}
