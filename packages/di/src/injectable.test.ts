import { expect, test } from 'bun:test';
import { __jbDecorate } from '@joinbud/decorators';
import { createInjector, inject, injectable, serviceOf, token } from './index.ts';

const site = (name: string) => ({ kind: 'function', name, module: 'src/api.ts' }) as const;

test('@injectable turns a factory into one reusable service descriptor', () => {
  const Url = token<string>('Url');
  const createApi = __jbDecorate(
    function createApi() {
      const base = inject(Url);
      return { user: (id: string) => `${base}/users/${id}` };
    },
    [injectable()],
    site('createApi'),
  );
  const descriptor = serviceOf(createApi);
  expect(serviceOf(createApi)).toBe(descriptor);
  expect(descriptor).toMatchObject({ name: 'createApi', providedIn: null });
  const injector = createInjector({
    providers: [{ provide: Url, useValue: 'https://x' }, descriptor],
  });
  expect(injector.get(descriptor).user('1')).toBe('https://x/users/1');
  expect(injector.get(descriptor)).toBe(injector.get(descriptor));
});

test('@injectable({ providedIn: "root" }) needs no registration', () => {
  const createClock = __jbDecorate(
    () => ({ now: () => 1 }),
    [injectable({ providedIn: 'root', name: 'Clock' })],
    site('createClock'),
  );
  const injector = createInjector();
  expect(injector.get(serviceOf(createClock)).now()).toBe(1);
  expect(serviceOf(createClock).name).toBe('Clock');
});

test('serviceOf rejects a function that is not @injectable', () => {
  expect(() => serviceOf(() => 1)).toThrow('is not @injectable');
});
