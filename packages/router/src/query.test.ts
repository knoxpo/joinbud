import { expect, test } from 'bun:test';
import { createRouteMatcher, defineQuery, defineRoutes, query, type RouteTarget } from './index';

const fields = defineQuery({
  tenant: {
    required: true,
    parse(values: readonly string[]) {
      if (values.length !== 1 || !values[0]) throw Error('tenant');
      return values[0];
    },
    serialize(value: string) {
      return [value];
    },
  },
  view: query.enum(['full', 'compact'], { default: 'full' }),
  page: query.integer({ min: 1, default: 1 }),
  tag: query.repeated(),
});
const routes = defineRoutes([
  { id: 'parent', path: 'p', query: fields, children: [{ id: 'child', path: 'c' }] },
  { id: 'fallback', path: '**' },
]);
const matcher = createRouteMatcher(routes, { rootId: 'test' });
type Target = RouteTarget<typeof routes>;
const target: Target = { routeId: 'child', query: { tenant: 'x' } };
test('required and defaulted inputs stay correlated across inherited fields', async () => {
  // @ts-expect-error Child navigation requires the query object.
  const absent: Target = { routeId: 'child' };
  // @ts-expect-error Required fields survive inherited defaults.
  const omitted: Target = { routeId: 'child', query: { page: 2 } };
  // @ts-expect-error Enum inputs retain their literal union.
  const invalid: Target = { routeId: 'child', query: { tenant: 'x', view: 'bad' } };
  for (const input of [absent, omitted, invalid])
    await expect(matcher.href(input, false)).rejects.toThrow('invalid-query');
  expect(await matcher.href(target)).toBe('/p/c?tenant=x');
  const plan = await matcher.recognize('/p/c?tenant=x&tag=one&tag=%26&other=a&other=b#box');
  expect(plan.get('child')?.queryParams).toEqual({
    tenant: 'x',
    view: 'full',
    page: 1,
    tag: ['one', '&'],
  });
  const patched = await matcher.queryHref(plan, 'child', { view: 'compact', page: 2 }, ['tag']);
  const next = await matcher.recognize(patched);
  expect(next.get('child')?.queryParams).toEqual({
    tenant: 'x',
    view: 'compact',
    page: 2,
    tag: [],
  });
  expect(next.get('child')?.queryParamMap.getAll('other')).toEqual(['a', 'b']);
  expect(next.url.fragment).toBe('box');
  expect(plan.get('child')?.queryParams.tag).toEqual(['one', '&']);
  // @ts-expect-error Required keys cannot be removed from an active route.
  await expect(matcher.queryHref(plan, 'child', {}, ['tenant'])).rejects.toThrow('invalid-query');
  // @ts-expect-error Only declared query keys are editable.
  await expect(matcher.queryHref(plan, 'child', { other: 'bad' })).rejects.toThrow(
    'unknown-query-key',
  );
});
test('URL and navigation reject invalid scalar inputs without falling through to a wildcard', async () => {
  for (const query of [
    '',
    'tenant=x&page=9007199254740992',
    'tenant=x&page=0',
    'tenant=x&page=2&page=3',
    'tenant=x&page=1e2',
    'tenant=x&view=bad',
    'tenant=x&view=full&view=compact',
  ])
    await expect(matcher.recognize(`/p/c?${query}`)).rejects.toThrow('invalid-query');
  for (const page of [NaN, Infinity, 0, 1.5, Number.MAX_SAFE_INTEGER + 1])
    await expect(matcher.href({ routeId: 'child', query: { tenant: 'x', page } })).rejects.toThrow(
      'invalid-query',
    );
  const encoded = await matcher.href({
    routeId: 'child',
    query: { tenant: 'x', page: 1, view: 'full', tag: ['α', '', 'α'] },
  });
  expect(encoded).not.toContain('page=');
  expect((await matcher.recognize(encoded)).get('child')?.queryParams.tag).toEqual(['α', '', 'α']);
});
