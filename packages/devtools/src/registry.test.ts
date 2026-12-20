import { expect, test } from 'bun:test';
import { createHotRegistry, type HotDefinition } from './index';

const opts = { application: 'tenant', environment: 'client' };
function definition(
  key = 'service.ts#Counter',
  step = 1,
): HotDefinition<{ add(): number }, number> {
  return {
    descriptorId: key,
    compatibility: 'v1',
    create(previous: number | undefined) {
      let value = previous ?? 0,
        active = false;
      return {
        service: {
          add() {
            if (!active) throw Error('inactive');
            value += step;
            return value;
          },
        },
        capture: () => value,
        activate() {
          active = true;
        },
        deactivate() {
          active = false;
        },
        dispose() {
          active = false;
        },
      };
    },
  };
}
test('applications own separate tokens and escaped actions follow compatible generations, including function receivers', () => {
  const a = createHotRegistry(opts),
    b = createHotRegistry(opts);
  const first = a.apply(definition()),
    independent = b.apply(definition());
  expect(first.token).not.toBe(independent.token);
  const add = first.service.add;
  expect(add()).toBe(1);
  const next = a.apply(definition(undefined, 2));
  expect(next).toBe(first);
  expect(add()).toBe(3);
  expect(independent.service.add()).toBe(1);
  expect(() => a.apply(definition(), independent)).toThrow(/own/);
  a.dispose();
  expect(add).toThrow(/remount/);
  b.dispose();
});
test('renamed identity remounts only the selected boundary and invalidates escaped actions', () => {
  const a = createHotRegistry(opts);
  const old = a.apply(definition()),
    other = a.apply(definition('sibling.ts#Counter'));
  const add = old.service.add;
  expect(add()).toBe(1);
  const changed = a.apply(definition('renamed.ts#Counter'), old);
  expect(changed.mountKey).not.toBe(old.mountKey);
  expect(changed.service.add()).toBe(1);
  expect(add).toThrow(/remount/);
  expect(other.service.add()).toBe(1);
  expect(a.inspect()).toHaveLength(2);
  a.dispose();
});
test('failed activation cleans candidate, resumes previous and keeps usable handle', () => {
  const a = createHotRegistry(opts),
    old = a.apply(definition());
  const candidate = definition();
  let cleaned = 0;
  expect(() =>
    a.apply({
      ...candidate,
      create(previous: number | undefined) {
        const next = candidate.create(previous);
        return {
          ...next,
          activate() {
            throw Error('activation failed');
          },
          dispose() {
            cleaned++;
          },
        };
      },
    }),
  ).toThrow(/activation failed/);
  expect(cleaned).toBe(1);
  expect(a.inspect()[0].generation).toBe(1);
  expect(a.inspect()[0].status).toBe('error');
  expect(old.service.add()).toBe(1);
  a.dispose();
});
test('retired cleanup failure reports the actual active generation', () => {
  const a = createHotRegistry(opts),
    first = definition();
  const old = a.apply({
    ...first,
    create(previous: number | undefined) {
      const next = first.create(previous);
      return {
        ...next,
        dispose() {
          throw Error('cleanup');
        },
      };
    },
  });
  const replacement = a.apply({ ...first, compatibility: 'v2' });
  expect(old.service === replacement.service).toBe(false);
  expect(replacement.service.add()).toBe(1);
  expect(a.inspect()[0].reason).toContain('Replacement active');
  a.dispose();
});
