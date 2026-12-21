import type {
  QueryMap,
  RouteDefinition,
  RouteMatch,
  RouteMatcher,
  RoutePlan,
  RouterOptions,
  RouteTable,
  RuntimeTarget,
} from './model.js';
import type { RecognitionOptions } from './policy.js';
import {
  checkSegment,
  type OutletBranch,
  type OwnerTrail,
  parseRouteUrl,
  type QueryPair,
  RouteError,
  reject,
  reserved,
  serializeRouteUrl,
} from './url.js';

interface Declaration {
  route: RouteDefinition;
  parent?: Declaration;
  pattern: string[];
  parameters: ReadonlySet<string>;
  codecs: QueryMap;
}

/** Table format this router reads (ADR-23). */
export const routeTableFormat = 1;

type Patterns = RouteTable['patterns'] | undefined;

function compile(route: RouteDefinition, parent?: Declaration, saved?: Patterns): Declaration {
  if (!route.id || typeof route.id !== 'string' || typeof route.path !== 'string')
    reject('invalid-route');
  if (
    (route.children && route.loadChildren) ||
    (route.component !== undefined && route.loadComponent) ||
    (route.redirectTo !== undefined &&
      (route.component !== undefined ||
        route.loadComponent ||
        route.children ||
        route.loadChildren ||
        route.resolve))
  )
    reject('conflicting-route-fields', route.id);
  if (route.redirectTo !== undefined) parseRouteUrl(route.redirectTo);
  if (
    route.requiredOutlets !== undefined &&
    (!Array.isArray(route.requiredOutlets) ||
      route.requiredOutlets.some((name) => typeof name !== 'string' || !name.trim()))
  )
    reject('invalid-outlet-name', route.id);
  if (route.outlet !== undefined && (typeof route.outlet !== 'string' || !route.outlet.trim()))
    reject('invalid-outlet-name', route.id);
  // AOT: the compiler already split and checked this path. A stale entry falls back to JIT.
  const ahead = saved && Object.hasOwn(saved, route.id) ? saved[route.id] : undefined;
  const trusted = ahead !== undefined && ahead.join('/') === route.path;
  const pattern = trusted ? [...ahead] : route.path === '' ? [] : route.path.split('/');
  const parameters = new Set(parent?.parameters);
  for (const part of pattern) {
    if (!trusted) checkSegment(part);
    if (part === '**' && (pattern.length !== 1 || route.children || route.loadChildren))
      reject('invalid-wildcard', route.id);
    if (part.startsWith(':')) {
      const name = part.slice(1);
      if (!name) reject('invalid-path-parameter', route.id);
      if (parameters.has(name)) reject('shadowed-path-parameter', `${route.id}: ${name}`);
      parameters.add(name);
    }
  }
  const codecs = new Map(parent?.codecs);
  for (const [key, codec] of Object.entries(route.query ?? {})) {
    if (
      !key ||
      key === reserved ||
      typeof codec.parse !== 'function' ||
      typeof codec.serialize !== 'function'
    )
      reject('invalid-query-codec', route.id);
    if (codecs.has(key) && codecs.get(key) !== codec) reject('query-codec-conflict', key);
    codecs.set(key, codec);
  }
  return { route, parent, pattern, parameters, codecs };
}

// Register a lazy module and all its inline descendants atomically after validating its IDs.
function registry(routes: readonly RouteDefinition[], saved?: Patterns) {
  const byId = new Map<string, Declaration>();
  const byParent = new Map<Declaration | undefined, readonly Declaration[]>();
  const loading = new Map<Declaration, Promise<readonly Declaration[]>>();
  function register(group: readonly RouteDefinition[], parent?: Declaration) {
    const added = new Map<string, Declaration>();
    const groups = new Map<Declaration | undefined, readonly Declaration[]>();
    function collect(children: readonly RouteDefinition[], owner?: Declaration) {
      if (!Array.isArray(children)) reject('invalid-route-list');
      const result = children.map((route: RouteDefinition) => {
        const item = compile(route, owner, saved);
        if (added.has(route.id) || byId.has(route.id)) reject('duplicate-route-id', route.id);
        added.set(route.id, item);
        if (route.children) collect(route.children, item);
        return item;
      });
      groups.set(owner, result);
      return result;
    }
    const result = collect(group, parent);
    for (const [id, item] of added) byId.set(id, item);
    for (const [owner, items] of groups) byParent.set(owner, items);
    return result;
  }
  const root = register(routes);
  async function children(owner: Declaration) {
    const ready = byParent.get(owner);
    if (ready) return ready;
    if (!owner.route.loadChildren) return [];
    let pending = loading.get(owner);
    if (!pending) {
      const load = owner.route.loadChildren;
      pending = Promise.resolve()
        .then(load)
        .catch((cause: unknown) => {
          throw Object.assign(new RouteError('lazy-load-failed', owner.route.id), { cause });
        })
        .then((rows) => register(rows, owner))
        .finally(() => loading.delete(owner));
      loading.set(owner, pending);
    }
    return pending;
  }
  return { byId, root, children };
}

interface Candidate {
  declaration: Declaration;
  trail: OwnerTrail;
  params: Readonly<Record<string, string>>;
  path: readonly string[];
}

interface Index {
  byFirst: Map<string, Declaration[]>;
  rest: Declaration[];
}
const indexes = new WeakMap<readonly Declaration[], Index>();

/**
 * The siblings that can match a path starting with `segment`, in declaration order: those whose
 * first segment is that literal, plus every one starting with a parameter, `**` or nothing.
 * Order is kept, so first-match, guards and backtracking see the same sequence as a full scan.
 */
export function candidates(
  items: readonly Declaration[],
  segment: string | undefined,
): readonly Declaration[] {
  // ponytail: a scan beats a map lookup on short lists; the cut-off is a guess, not measured.
  if (items.length < 8) return items;
  let index = indexes.get(items);
  if (!index) {
    const byFirst = new Map<string, Declaration[]>();
    const rest: Declaration[] = [];
    for (const item of items) {
      const first = item.pattern[0];
      if (first === undefined || first === '**' || first.startsWith(':')) {
        rest.push(item);
        for (const list of byFirst.values()) list.push(item);
      } else {
        const list = byFirst.get(first);
        if (list) list.push(item);
        else byFirst.set(first, [...rest, item]);
      }
    }
    index = { byFirst, rest };
    indexes.set(items, index);
  }
  return (segment !== undefined && index.byFirst.get(segment)) || index.rest;
}

function consume(item: Declaration, remaining: readonly string[], parent?: Candidate) {
  const { pattern, route } = item;
  const all = pattern[0] === '**';
  if (!all && pattern.length > remaining.length) return undefined;
  if (!all)
    for (let i = 0; i < pattern.length; i++)
      if (!pattern[i].startsWith(':') && pattern[i] !== remaining[i]) return undefined;
  const params: Record<string, string> = Object.assign(Object.create(null), parent?.params);
  if (!all)
    for (let i = 0; i < pattern.length; i++)
      if (pattern[i].startsWith(':')) params[pattern[i].slice(1)] = remaining[i];
  const length = all ? remaining.length : pattern.length;
  const trail: OwnerTrail = Object.freeze([
    ...(parent?.trail ?? []),
    Object.freeze([route.outlet ?? null, route.id] as const),
  ]);
  return {
    next: remaining.slice(length),
    node: {
      declaration: item,
      trail,
      params,
      path: [...(parent?.path ?? []), ...remaining.slice(0, length)],
    } satisfies Candidate,
  };
}

function encodeQuery(codecs: QueryMap, values: object) {
  const queryPairs: QueryPair[] = [];
  for (const [key, input] of Object.entries(values)) {
    const codec = codecs.get(key);
    if (!codec) reject('unknown-query-key', key);
    try {
      const fields = codec.serialize(input);
      if (
        !Array.isArray(fields) ||
        (codec.required && !fields.length) ||
        fields.some((value) => typeof value !== 'string')
      )
        reject('invalid-query', key);
      for (const value of fields) queryPairs.push([key, value]);
    } catch (cause) {
      throw Object.assign(new RouteError('invalid-query', key), { cause });
    }
  }

  return queryPairs;
}

function readQuery(codecs: QueryMap, raw: Map<string, string[]>) {
  const output: Record<string, unknown> = Object.create(null);
  for (const [key, codec] of codecs) {
    try {
      const fields = raw.get(key) ?? [];
      if (codec.required && !fields.length) reject('invalid-query', key);
      output[key] = codec.parse(Object.freeze([...fields]));
    } catch (cause) {
      throw Object.assign(new RouteError('invalid-query', key), { cause });
    }
  }
  return Object.freeze(output);
}

export function resolveOwner<T extends { trail: OwnerTrail }>(
  available: readonly T[],
  trail: OwnerTrail,
): T | undefined {
  if (!trail.length) return undefined;
  const key = JSON.stringify(trail);
  const matches = available.filter((row) => JSON.stringify(row.trail) === key);
  if (!matches.length) reject('inactive-owner');
  if (matches.length > 1) reject('ambiguous-owner');
  return matches[0];
}
export function checkOutlet(names: readonly (string | undefined)[], name: string) {
  if (!names.includes(name)) reject('unknown-outlet', name);
}

/** Bind headless recognition and link construction to one application's static declarations.
 * @typeParam Routes - Route tuple with literal IDs and codec contracts.
 * @param routes - Root definitions from explicit authoring or generated files.
 * @param options - Root identity and lazy ancestry hints.
 * @returns A matcher retaining route declaration modules and no per-request navigation state.
 */
export function createRouteMatcher<const Routes extends readonly RouteDefinition[]>(
  routes: Routes,
  options: RouterOptions,
): RouteMatcher<Routes> {
  if (!options.rootId) reject('invalid-root-id');
  const table = options.routeTable;
  if (table && table.format !== routeTableFormat)
    console.warn(
      `Joinbud router ignores route table format ${table.format} and validates routes at run time. Regenerate with this router version.`,
    );
  const tree = registry(routes, table?.format === routeTableFormat ? table.patterns : undefined);
  const plans = new WeakSet<RoutePlan<Routes>>();

  async function recognize(
    href: string,
    policy: RecognitionOptions = {},
  ): Promise<RoutePlan<Routes>> {
    const url = parseRouteUrl(href);
    const raw = new Map<string, string[]>();
    for (const [key, value] of url.queryPairs) {
      const current = raw.get(key);
      if (current) current.push(value);
      else raw.set(key, [value]);
    }
    const queryParamMap = Object.freeze({
      get: (key: string) => raw.get(key)?.[0] ?? null,
      getAll: (key: string) => Object.freeze([...(raw.get(key) ?? [])]),
    });
    const cache = new WeakMap<Candidate, RouteMatch>();
    function snapshot(node: Candidate): RouteMatch {
      const existing = cache.get(node);
      if (existing) return existing;
      const match = Object.freeze({
        route: node.declaration.route,
        trail: node.trail,
        params: Object.freeze(node.params),
        queryParams: readQuery(node.declaration.codecs, raw),
        queryParamMap,
        fragment: url.fragment,
        instanceKey: JSON.stringify([options.rootId, node.trail, node.path]),
      });
      cache.set(node, match);
      return match;
    }
    async function branch(
      items: readonly Declaration[],
      segments: readonly string[],
      edge: string | null,
      parent?: Candidate,
    ): Promise<Candidate[] | undefined> {
      for (const item of candidates(items, segments[0])) {
        if ((item.route.outlet ?? null) !== edge) continue;
        const match = consume(item, segments, parent);
        if (!match) continue;
        if (policy.allow && !(await policy.allow(snapshot(match.node)))) continue;
        const children = await tree.children(item);
        const nested = await branch(children, match.next, null, match.node);
        if (nested) return [match.node, ...nested];
        if (!match.next.length) return [match.node];
      }
      return undefined;
    }

    // A router containing only named roots can have an empty primary branch.
    const primary = await branch(tree.root, url.primary, null);
    if (!primary && (url.primary.length || tree.root.some((item) => !item.route.outlet)))
      reject('unmatched-primary');
    const nodes = primary ?? [];
    for (const [trail, edge, segments] of url.outlets) {
      const owner = resolveOwner(nodes, trail);
      const items = owner ? await tree.children(owner.declaration) : tree.root;
      checkOutlet(
        items.map((i) => i.route.outlet),
        edge,
      );
      const found = await branch(items, segments, edge, owner);
      if (!found) reject('unmatched-outlet', edge);
      nodes.push(...found);
    }
    for (const owner of nodes) {
      for (const name of owner.declaration.route.requiredOutlets ?? []) {
        const depth = owner.trail.length;
        const placed = nodes.some(
          (node) =>
            node.trail.length === depth + 1 &&
            node.trail[depth][0] === name &&
            JSON.stringify(node.trail.slice(0, depth)) === JSON.stringify(owner.trail),
        );
        if (!placed) reject('missing-required-outlet', `${owner.declaration.route.id}: ${name}`);
      }
    }
    const activeCodecs = new Map<string, unknown>();
    const matches: RouteMatch[] = nodes.map((node) => {
      const { codecs } = node.declaration;
      for (const [key, codec] of codecs) {
        if (activeCodecs.has(key) && activeCodecs.get(key) !== codec)
          reject('query-codec-conflict', key);
        activeCodecs.set(key, codec);
      }
      return snapshot(node);
    });
    if (nodes.some((node) => node.declaration.route.strictQuery))
      for (const key of raw.keys()) if (!activeCodecs.has(key)) reject('unknown-query-key', key);
    const plan: RoutePlan<Routes> = {
      rootId: options.rootId,
      url,
      href: serializeRouteUrl(url),
      matches: Object.freeze(matches),
      get: ((id: string) =>
        matches.find((match) => match.route.id === id)) as RoutePlan<Routes>['get'],
    };
    plans.add(plan);
    return Object.freeze(plan);
  }

  async function href(target: RuntimeTarget, validate = true) {
    if (!tree.byId.has(target.routeId)) {
      const hints =
        options.lazyAncestors && Object.hasOwn(options.lazyAncestors, target.routeId)
          ? options.lazyAncestors[target.routeId]
          : [];
      for (const ownerId of hints) {
        const owner = tree.byId.get(ownerId);
        if (!owner?.route.loadChildren) reject('invalid-lazy-hint', ownerId);
        await tree.children(owner);
      }
    }
    const leaf = tree.byId.get(target.routeId);
    if (!leaf) reject('unknown-route-id', target.routeId);
    const chain: Declaration[] = [];
    for (let item: Declaration | undefined = leaf; item; item = item.parent) chain.unshift(item);
    const primary: string[] = [],
      outlets: OutletBranch[] = [];
    let segments = primary;
    const trail: Array<readonly [string | null, string]> = [];
    if (Object.keys(target.params ?? {}).some((k) => !leaf.parameters.has(k)))
      reject('unknown-path-parameter');
    for (const { route, pattern } of chain) {
      if (route.outlet) {
        segments = [];
        outlets.push([[...trail], route.outlet, segments]);
      }
      trail.push([route.outlet ?? null, route.id]);
      for (const part of pattern) {
        if (part === '**') reject('wildcard-link', route.id);
        let value = part;
        if (part.startsWith(':')) {
          const key = part.slice(1);
          if (!target.params || !Object.hasOwn(target.params, key))
            reject('missing-path-parameter', key);
          value = target.params[key];
        }
        checkSegment(value);
        segments.push(value);
      }
    }
    const queryPairs = encodeQuery(leaf.codecs, target.query ?? {});
    for (const [key, codec] of leaf.codecs)
      if (codec.required && !queryPairs.some(([k]) => k === key)) reject('invalid-query', key);
    const result = serializeRouteUrl({
      primary,
      outlets,
      queryPairs,
      fragment: target.fragment ?? null,
    });
    if (!validate) return result;
    const plan = await recognize(result);
    if (!plan.matches.some((match) => match.route.id === target.routeId))
      reject('shadowed-route', target.routeId);
    return result;
  }

  async function prefetch(href: string) {
    let guarded = false;
    const plan = await recognize(href, {
      allow(match) {
        if (match.route.canMatch?.length) guarded = true;
        return !guarded;
      },
    }).catch((error: unknown) => {
      if (!guarded) throw error;
    });
    if (!plan || guarded) return;
    await Promise.all(
      plan.matches.map(async ({ route }) => {
        if (!route.loadComponent) return;
        try {
          await route.loadComponent();
        } catch (cause) {
          throw Object.assign(new RouteError('lazy-load-failed', route.id), { cause });
        }
      }),
    );
  }

  return {
    recognize,
    prefetch,
    href: (target, validate) => href(target as RuntimeTarget, validate),
    async queryHref(plan, id, values, remove = []) {
      if (!plans.has(plan) || !plan.get(id)) reject('foreign-owner');
      const item = tree.byId.get(id);
      if (!item) reject('foreign-owner');
      const changed = new Set(Object.keys(values));
      for (const key of remove) {
        if (typeof key !== 'string' || !item.codecs.has(key))
          reject('unknown-query-key', String(key));
        if (changed.has(key) || item.codecs.get(key)?.required) reject('invalid-query', key);
        changed.add(key);
      }
      const queryPairs = plan.url.queryPairs.filter(([key]) => !changed.has(key));
      queryPairs.push(...encodeQuery(item.codecs, values));
      return (await recognize(serializeRouteUrl({ ...plan.url, queryPairs }))).href;
    },
    async outletHref(plan, owner, name, segments) {
      if (!plans.has(plan) || (owner && !plan.matches.includes(owner))) reject('foreign-owner');
      const declaration = owner ? tree.byId.get(owner.route.id) : undefined;
      const children = declaration ? await tree.children(declaration) : tree.root;
      checkOutlet(
        children.map((child) => child.route.outlet),
        name,
      );
      const trail = owner?.trail ?? [];
      const hasPrefix = (other: OwnerTrail) =>
        other.length >= trail.length &&
        trail.every(([e, id], i) => other[i][0] === e && other[i][1] === id);
      const outlets = plan.url.outlets.filter(
        ([other, edge]) =>
          !hasPrefix(other) ||
          (other.length === trail.length ? edge !== name : other[trail.length][0] !== name),
      );
      if (segments !== null) outlets.push([trail, name, segments]);
      const updated = serializeRouteUrl({ ...plan.url, outlets });
      return (await recognize(updated)).href;
    },
  };
}
