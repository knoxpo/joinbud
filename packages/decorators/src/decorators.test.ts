import { describe, expect, test } from 'bun:test';
import {
  __jbDecorate,
  type AnyFunction,
  decoratorsOf,
  defineDecorator,
  type FunctionDecoratorContext,
} from './index.ts';

const site = { kind: 'function', name: 'add', module: 'src/math.ts' } as const;
const add = (a: number, b: number) => a + b;

describe('__jbDecorate', () => {
  test('applies decorators last first and records them in source order', () => {
    const order: string[] = [];
    const tag = (name: string) =>
      defineDecorator(name, (fn: AnyFunction) => {
        order.push(name);
        return (...args: unknown[]) => fn(...args);
      });
    const out = __jbDecorate(add, [tag('outer'), tag('inner')], site);
    expect(order).toEqual(['inner', 'outer']);
    expect(out(2, 3)).toBe(5);
    expect(decoratorsOf(out)?.decorators).toEqual(['outer', 'inner']);
    expect(decoratorsOf(add)).toBeUndefined();
  });

  test('shares metadata and runs initializers once after every decorator', () => {
    const seen: unknown[] = [];
    const path = (pattern: string) =>
      defineDecorator('path', (_fn, ctx) => {
        ctx.metadata.path = pattern;
        ctx.addInitializer(() => seen.push(ctx.metadata.cached));
        return undefined;
      });
    const cached = defineDecorator('cache', (_fn, ctx) => {
      ctx.metadata.cached = true;
      return undefined;
    });
    const out = __jbDecorate(add, [cached, path('/add')], site);
    expect(out).toBe(add);
    expect(seen).toEqual([true]);
    expect(decoratorsOf(out)).toMatchObject({
      name: 'add',
      module: 'src/math.ts',
      metadata: { path: '/add', cached: true },
    });
  });

  test('rejects bad decorators and late initializers', () => {
    expect(() => __jbDecorate(add, [1 as never], site)).toThrow(TypeError);
    expect(() => __jbDecorate(add, [() => 1 as never], site)).toThrow('returned a non-function');
    const contexts: FunctionDecoratorContext[] = [];
    __jbDecorate(add, [(_fn, ctx) => void contexts.push(ctx)], site);
    expect(() => contexts[0]?.addInitializer(() => {})).toThrow('after decoration finished');
  });
});
