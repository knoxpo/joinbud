import { expect, test } from 'bun:test';
import {
  createInjector,
  type Injector,
  inject,
  onActivate,
  onDispose,
  override,
  runInInjectionContext,
  service,
  token,
} from '@joinbud/di';
import { effect, signal } from '@joinbud/signals';

test('A-02 owner caches, independent roots and child overrides', () => {
  const id = token<string>('key');
  const other = token<string>('key');
  const item = service(() => ({ owner: inject(id) }), { name: 'item', providedIn: 'root' });
  const root = createInjector({ providers: [{ provide: id, useValue: 'root' }] });
  const editor = (owner: Injector, name: string) =>
    owner.createChild({ providers: [item, { provide: id, useValue: name }] });
  const a = editor(root, 'A'),
    b = editor(root, 'B');
  expect(a.get(item)).toBe(a.get(item));
  expect(a.get(item)).not.toBe(b.get(item));
  expect(b.get(item).owner).toBe('B');
  expect(root.get(item).owner).toBe('root');
  expect(a.get(other, { optional: true })).toBeUndefined();
  expect(a.get(item, { skipSelf: true })).toBe(root.get(item));
  const request = createInjector({ providers: [{ provide: id, useValue: 'request' }] });
  expect(request.get(item)).not.toBe(root.get(item));
  root.dispose();
  request.dispose();
  expect(() => a.get(item)).toThrow('disposed');
});

test('A-03 factories and aliases resolve at the provider owner; lookup restrictions are explicit', () => {
  const api = token<string>('api'),
    alias = token<string>('alias');
  const root = createInjector({ providers: [{ provide: alias, useExisting: api }] });
  const child = root.createChild({ providers: [{ provide: api, useFactory: () => 'child' }] });
  expect(() => child.get(alias)).toThrow('Missing provider: api');
  expect(() => child.get(alias, { self: true })).toThrow('Missing provider: alias');
  expect(() => child.get(api, { self: true, skipSelf: true })).toThrow('cannot be combined');
  const unbound = service(() => 42, { name: 'explicit', providedIn: null });
  expect(() => root.get(unbound)).toThrow('Missing provider');
  expect(() => root.get(api, { skipSelf: true })).toThrow('Missing provider');
  root.dispose();
});

test('multi lookup preserves order, locality, frozen identity and explicit parent composition', () => {
  const hooks = token<string>('hooks', { multi: true });
  const root = createInjector({
    providers: [
      { provide: hooks, useValue: 'A', multi: true },
      { provide: hooks, useValue: 'B', multi: true },
    ],
  });
  const child = root.createChild({
    providers: [{ provide: hooks, useFactory: () => 'C', multi: true }],
  });
  expect(child.get(hooks)).toEqual(['C']);
  const joined = child.get(hooks, { includeParent: true });
  expect(joined).toEqual(['A', 'B', 'C']);
  expect(joined).toBe(child.get(hooks, { includeParent: true }));
  expect(Object.isFrozen(joined)).toBe(true);
  expect(() => createInjector({ providers: [{ provide: hooks, useValue: ['wrong'] }] })).toThrow(
    'mix single and multi',
  );
  const key = token<string>('single');
  expect(() =>
    createInjector({
      providers: [
        { provide: key, useValue: 'a' },
        { provide: key, useValue: 'b' },
      ],
    }),
  ).toThrow('Duplicate provider');
  const replaced = createInjector({
    providers: [{ provide: key, useValue: 'a' }, override({ provide: key, useValue: 'b' })],
  });
  expect(replaced.get(key)).toBe('b');
  expect(() => replaced.get(key, { includeParent: true })).toThrow('requires a multi token');
  root.dispose();
  replaced.dispose();
});

test('A-04 cycles include factory/alias paths, partial failure releases only new dependencies and retry constructs afresh', () => {
  const x = token<number>('x'),
    y = token<number>('y');
  const cyclic = createInjector({
    providers: [
      { provide: x, useExisting: y },
      { provide: y, useFactory: () => inject(x) },
    ],
  });
  expect(() => cyclic.get(x)).toThrow('x -> y -> x');
  expect(() => cyclic.get(x)).toThrow('x -> y -> x');
  const log: string[] = [];
  let sequence = 0;
  const dep = service(
    () => {
      const id = ++sequence;
      onDispose(() => log.push(`release ${id}`));
      return id;
    },
    { name: 'dep', providedIn: 'root' },
  );
  let shouldFail = true;
  const fragile = service(
    () => {
      const id = inject(dep);
      onDispose(() => log.push(`fragile ${id}`));
      if (shouldFail) throw Error('failed');
      return id;
    },
    { name: 'fragile', providedIn: 'root' },
  );
  const catches = service(
    () => {
      try {
        inject(fragile);
      } catch {
        return 'recovered';
      }
      return 'ok';
    },
    { name: 'catches', providedIn: 'root' },
  );
  const root = createInjector();
  expect(root.get(catches)).toBe('recovered');
  expect(log).toEqual(['fragile 1', 'release 1']);
  shouldFail = false;
  expect(root.get(fragile)).toBe(2);
  expect(root.get(dep)).toBe(2);
  root.dispose();
  root.dispose();
  cyclic.dispose();
  expect(log).toEqual(['fragile 1', 'release 1', 'fragile 2', 'release 2']);
});

test('an active ancestor shares speculative candidates without activating abandoned work', async () => {
  const log: string[] = [];
  const trigger = signal(0);
  const shared = service(
    () => {
      onActivate(() => {
        log.push('active');
        return () => log.push('inactive');
      });
      onDispose(() => log.push('disposed'));
      effect(() => {
        log.push(`effect ${trigger()}`);
      });
      return {};
    },
    { name: 'shared', providedIn: 'root' },
  );
  const root = createInjector();
  root.activate();
  const abandoned = root.createChild().beginResolution();
  const candidate = abandoned.get(shared);
  const sibling = root.createChild().beginResolution();
  expect(sibling.get(shared)).toBe(candidate);
  abandoned.discard();
  await Promise.resolve();
  expect(log).toEqual([]);
  sibling.commit();
  sibling.commit();
  sibling.discard();
  expect(log).toEqual(['active']);
  await Promise.resolve();
  expect(log).toEqual(['active', 'effect 0']);
  expect(root.get(shared)).toBe(candidate);
  root.deactivate();
  trigger.set(1);
  await Promise.resolve();
  root.activate();
  await Promise.resolve();
  root.dispose();
  expect(log).toEqual([
    'active',
    'effect 0',
    'inactive',
    'active',
    'effect 1',
    'inactive',
    'disposed',
  ]);
});

test('an abandoned first read does not publish; explicit late acquisition activates or rolls back', () => {
  const log: string[] = [];
  let generation = 0,
    fail = true;
  const lazy = service(
    () => {
      const id = ++generation;
      onActivate(() => {
        log.push(`start ${id}`);
        if (fail) throw Error('activation');
        return () => log.push(`stop ${id}`);
      });
      onDispose(() => log.push(`dispose ${id}`));
      return id;
    },
    { name: 'lazy', providedIn: 'root' },
  );
  const root = createInjector();
  root.activate();
  const draft = root.beginResolution();
  expect(draft.get(lazy)).toBe(1);
  draft.discard();
  draft.discard();
  expect(log).toEqual(['dispose 1']);
  expect(() => root.get(lazy)).toThrow('activation');
  fail = false;
  expect(root.get(lazy)).toBe(3);
  root.dispose();
  expect(log).toEqual(['dispose 1', 'start 2', 'dispose 2', 'start 3', 'stop 3', 'dispose 3']);
});

test('transients use owner cleanup, borrowed values remain external, cleanup errors do not skip later cleanup', () => {
  const log: string[] = [];
  const value = {
    dispose() {
      log.push('unexpected');
    },
  };
  const borrowed = token<typeof value>('borrowed');
  const alias = token<typeof value>('alias');
  const root = createInjector({
    providers: [
      { provide: borrowed, useValue: value },
      { provide: alias, useExisting: borrowed },
    ],
  });
  const child = root.createChild();
  const transient = service(
    () => {
      const id = log.push('new');
      onDispose(() => {
        log.push(`dispose ${id}`);
        throw Error(`cleanup ${id}`);
      });
      return {};
    },
    { name: 'transient' },
  );
  expect(child.get(alias)).toBe(value);
  expect(child.construct(transient)).not.toBe(child.construct(transient));
  expect(() => root.dispose()).toThrow(AggregateError);
  expect(log).toEqual(['new', 'new', 'dispose 2', 'dispose 1']);
  root.dispose();
});

test('injection contexts nest, restore after failure, and end before await continuations', async () => {
  const k = token<string>('key');
  const a = createInjector({ providers: [{ provide: k, useValue: 'a' }] }),
    b = createInjector({ providers: [{ provide: k, useValue: 'b' }] });
  const result = runInInjectionContext(a, async () => {
    const value = inject(k);
    expect(() =>
      runInInjectionContext(b, () => {
        expect(inject(k)).toBe('b');
        throw Error('stop');
      }),
    ).toThrow('stop');
    expect(inject(k)).toBe('a');
    await Promise.resolve();
    expect(() => inject(k)).toThrow('synchronous injection context');
    return value;
  });
  expect(() => inject(k)).toThrow('synchronous injection context');
  expect(await result).toBe('a');
  a.dispose();
  b.dispose();
});

test('overlapping drafts retain an inactive dependency after failed commit and settle it once', () => {
  const log: string[] = [];
  let first = true;
  const dep = service(
    () => {
      onActivate(() => {
        log.push('dep start');
        return () => log.push('dep stop');
      });
      onDispose(() => log.push('dep dispose'));
      return {};
    },
    { name: 'dep', providedIn: 'root' },
  );
  const owner = createInjector();
  owner.activate();
  const failing = owner.beginResolution();
  const top = service(
    () => {
      const value = inject(dep);
      onActivate(() => {
        if (first) {
          first = false;
          failing.discard();
        }
      });
      return value;
    },
    { name: 'top', providedIn: 'root' },
  );
  const value = failing.get(top);
  const surviving = owner.beginResolution();
  expect(surviving.get(dep)).toBe(value);
  expect(() => failing.commit()).toThrow('Reentrant resolution publication');
  expect(log).toEqual(['dep start', 'dep stop']);
  surviving.commit();
  expect(owner.get(dep)).toBe(value);
  expect(owner.get(top)).toBe(value);
  owner.dispose();
  expect(log).toEqual(['dep start', 'dep stop', 'dep start', 'dep stop', 'dep dispose']);
});

test('activation rollback prevents reentrant parent disposal and allows a clean retry', () => {
  const root = createInjector(),
    child = root.createChild();
  let first = true;
  let started = 0;
  const x = service(
    () => {
      onActivate(() => {
        if (first) {
          first = false;
          root.dispose();
        }
        started++;
        return () => {
          started--;
        };
      });
      return {};
    },
    { name: 'x' },
  );
  child.construct(x);
  expect(() => child.activate()).toThrow('Reentrant injector publication');
  expect(started).toBe(0);
  child.activate();
  expect(started).toBe(1);
  root.dispose();
  expect(started).toBe(0);
});

test('a failing service effect reaches the injector handler and children inherit it', async () => {
  const errors: unknown[] = [];
  const trigger = signal(0);
  const noisy = service(
    () => {
      effect(() => {
        if (trigger() === 1) throw new Error('boom');
      });
      return {};
    },
    { name: 'noisy', providedIn: null },
  );
  const root = createInjector({ onError: (error) => errors.push(error) });
  const child = root.createChild({ providers: [noisy] });
  root.activate();
  child.activate();
  child.get(noisy);
  await Promise.resolve();
  trigger.set(1);
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(errors.map(String)).toEqual(['Error: boom']);
  root.dispose();
});

test('committing a draft after its owner was disposed releases its candidates', () => {
  let disposed = 0;
  const held = service(
    () => {
      onDispose(() => disposed++);
      return {};
    },
    { name: 'held', providedIn: 'root' },
  );
  const root = createInjector();
  const draft = root.beginResolution();
  draft.get(held);
  root.dispose();
  expect(() => draft.commit()).toThrow('disposed');
  expect(disposed).toBe(1);
});
