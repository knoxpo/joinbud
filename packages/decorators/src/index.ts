/**
 * Decorators on plain functions. Authored as `@cache() export function f() {}`; the Vite or Bun
 * plugin lowers that to `__jbDecorate(function f() {}, [cache()], meta)`. This module is the
 * whole runtime and has no dependencies, so any TypeScript project can use it.
 */

/** Any function: the widest shape a decorator can be declared for. */
// biome-ignore lint/suspicious/noExplicitAny: a decorator must accept every function shape.
export type AnyFunction = (...args: any[]) => any;

/** What a decorator receives besides the function, modelled on TC39's method decorator context. */
export interface FunctionDecoratorContext {
  /** Always `function`; class decorators belong to TypeScript. */
  readonly kind: 'function';
  /** The declared function name, or `default` for an anonymous default export. */
  readonly name: string;
  /** Package-relative module path, for example `src/users.ts`. */
  readonly module: string;
  /** Shared by every decorator on this function; read later with {@link decoratorsOf}. */
  readonly metadata: Record<PropertyKey, unknown>;
  /**
   * Runs once, after every decorator on this function has been applied.
   * @param initializer - Called with no arguments.
   */
  addInitializer(initializer: () => void): void;
}

/**
 * Returns a replacement function, or nothing to keep the one it was given.
 * @typeParam F - The decorated function's type; a replacement must have the same type.
 */
export type FunctionDecorator<F extends AnyFunction = AnyFunction> = (
  fn: F,
  context: FunctionDecoratorContext,
) => F | undefined;

/** What the compiler passes as the third argument of {@link __jbDecorate}. */
export interface DecorationSite {
  /** Always `function`. */
  kind: 'function';
  /** The declared function name, or `default`. */
  name: string;
  /** Package-relative module path. */
  module: string;
}

/** What {@link decoratorsOf} returns for a decorated function. */
export interface Decoration {
  /** The declared function name, or `default`. */
  readonly name: string;
  /** Package-relative module path. */
  readonly module: string;
  /** Decorator names in source order. An unnamed decorator is listed as `anonymous`. */
  readonly decorators: readonly string[];
  /** What the decorators stored in their context's `metadata`, frozen. */
  readonly metadata: Readonly<Record<PropertyKey, unknown>>;
}

const names = new WeakMap<AnyFunction, string>();
const decorations = new WeakMap<AnyFunction, Decoration>();

/**
 * Names a decorator so {@link decoratorsOf} can report it. For arguments, wrap it in a factory:
 * `const cache = (ttl: number) => defineDecorator('cache', (fn) => ...)`.
 * @typeParam F - The function type the decorator accepts and returns.
 * @param name - Name reported by {@link decoratorsOf}.
 * @param apply - Receives the function and its context; returns a replacement or nothing.
 * @returns The decorator.
 */
export function defineDecorator<F extends AnyFunction = AnyFunction>(
  name: string,
  apply: FunctionDecorator<F>,
): FunctionDecorator<F> {
  const decorator: FunctionDecorator<F> = (fn, context) => apply(fn, context);
  names.set(decorator, name);
  return decorator;
}

/**
 * Applies `decorators` to `fn`, last first (TC39 order), and returns the result. Emitted by the
 * compiler; call it by hand only to decorate without the plugin.
 * @typeParam F - The decorated function's type, inferred from `fn` alone.
 * @param fn - The function as written.
 * @param decorators - Decorator values in source order.
 * @param site - Where the function is declared.
 * @returns The decorated function.
 */
export function __jbDecorate<F extends AnyFunction>(
  fn: F,
  // Inferred from `fn` alone, so a generic decorator factory (`@cache()`) takes its type
  // arguments from the function it decorates and never widens it.
  decorators: readonly FunctionDecorator<NoInfer<F>>[],
  site: DecorationSite,
): F {
  const metadata: Record<PropertyKey, unknown> = Object.create(null);
  const initializers: (() => void)[] = [];
  let done = false;
  const context: FunctionDecoratorContext = {
    kind: 'function',
    name: site.name,
    module: site.module,
    metadata,
    addInitializer(initializer) {
      if (done) throw new TypeError('addInitializer called after decoration finished');
      if (typeof initializer !== 'function')
        throw new TypeError('An initializer must be a function');
      initializers.push(initializer);
    },
  };
  let result = fn;
  for (let i = decorators.length - 1; i >= 0; i--) {
    const decorator = decorators[i];
    if (typeof decorator !== 'function') {
      throw new TypeError(`Decorator ${i} on ${site.module}#${site.name} is not a function`);
    }
    const next = decorator(result, context);
    if (next === undefined) continue;
    if (typeof next !== 'function') {
      throw new TypeError(
        `Decorator ${names.get(decorator) ?? i} on ${site.module}#${site.name} returned a non-function`,
      );
    }
    result = next;
  }
  done = true;
  decorations.set(result, {
    name: site.name,
    module: site.module,
    decorators: decorators.map((d) => names.get(d) ?? 'anonymous'),
    metadata: Object.freeze(metadata),
  });
  for (const initializer of initializers) initializer();
  return result;
}

/**
 * How a function was decorated.
 * @param fn - A function returned by {@link __jbDecorate}.
 * @returns Its decoration, or `undefined` when it was not decorated.
 */
export function decoratorsOf(fn: AnyFunction): Decoration | undefined {
  return decorations.get(fn);
}
