import type { RecognitionOptions, RoutePolicies } from './policy.js';
import type { OwnerTrail, RouteUrl } from './url.js';

/** Convert one repeated raw query field into application data and encode typed navigation inputs.
 * @typeParam Input - Value accepted when constructing a navigation URL.
 * @typeParam Output - Validated value available to route consumers.
 */
export interface QueryCodec<Input, Output> {
  /** Require an explicit value on absolute navigation and in incoming URLs. */
  readonly required?: boolean;
  /** Validate all raw values for this key. Empty input can select the codec's default.
   * @param values - Decoded values in URL order.
   * @returns Validated application data.
   */
  parse(values: readonly string[]): Output;
  /** Encode a typed value. Return an empty list to omit a default from the URL.
   * @param value - Application navigation input.
   * @returns Decoded query values for the URL serializer.
   */
  serialize(value: Input): readonly string[];
}

/** Static authoring model used by explicit configuration and generated route declarations. */
export interface RouteDefinition extends RoutePolicies {
  /** Stable application-wide identifier, independent of path and ancestry. */
  readonly id: string;
  /** Relative slash-separated pattern supporting literals, :parameters, an empty path or terminal **. */
  readonly path: string;
  /** Local named outlet of the parent. Omit to use its primary outlet. */
  readonly outlet?: string;
  /** Opaque renderer value left untouched by headless recognition. */
  readonly component?: unknown;
  /** Import the selected renderer when the rendering integration requires it. */
  readonly loadComponent?: () => Promise<unknown>;
  /** Inline children in first-complete-match order. */
  readonly children?: readonly RouteDefinition[];
  /** Import child route definitions separately from their components. */
  readonly loadChildren?: () => Promise<readonly RouteDefinition[]>;
  /** Query codecs inherited by descendants. Reuse the same codec for shared keys. */
  readonly query?: Readonly<Record<string, QueryCodec<never, unknown>>>;
  /** When matched, reject URL query keys that no active route declares instead of preserving them. */
  readonly strictQuery?: boolean;
  /** Local named outlets that must carry a branch in every URL activating this route. */
  readonly requiredOutlets?: readonly string[];
  /** Root-relative URL returned as a redirect outcome. Cannot be combined with components, children or resolvers. */
  readonly redirectTo?: string;
}

/** Retain literal IDs, route patterns and codec types while checking the declaration shape.
 * @typeParam Routes - The application's static route tuple.
 * @param routes - Root or lazy feature declarations in matching order.
 * @returns The supplied immutable-by-contract route list.
 */
export function defineRoutes<const Routes extends readonly RouteDefinition[]>(
  routes: Routes,
): Routes {
  return routes;
}

type Keys<Path extends string> = Path extends `${infer First}/${infer Rest}`
  ? Keys<First> | Keys<Rest>
  : Path extends `:${infer Key}`
    ? Key
    : never;
type Children<R> = R extends { readonly children: readonly (infer Child)[] }
  ? Child
  : R extends { readonly loadChildren: () => Promise<readonly (infer Child)[]> }
    ? Child
    : never;
type OwnQuery<R> = R extends { readonly query: infer Q } ? Q : Record<never, never>;
type Entry<
  R,
  Ancestors extends string = never,
  ParentQuery = Record<never, never>,
> = R extends RouteDefinition
  ? string extends R['id']
    ? { id: string; params: string; query: NonNullable<RouteDefinition['query']>; path: string }
    :
        | {
            id: R['id'];
            params: Ancestors | Keys<R['path']>;
            query: ParentQuery & OwnQuery<R>;
            path: R['path'];
          }
        | Entry<Children<R>, Ancestors | Keys<R['path']>, ParentQuery & OwnQuery<R>>
  : never;

interface Signature {
  id: string;
  params: string;
  query: object;
  path: string;
}
type RequiredKeys<Q> = {
  [K in keyof Q]-?: Q[K] extends { readonly required: true } ? K : never;
}[keyof Q];
type Inputs<Q> = {
  readonly [K in keyof Q]: Q[K] extends QueryCodec<infer I, unknown> ? I : never;
};
type NavigationQuery<Q> = keyof Q extends never
  ? { readonly query?: never }
  : RequiredKeys<Q> extends never
    ? { readonly query?: Partial<Inputs<Q>> }
    : { readonly query: Partial<Inputs<Q>> & Pick<Inputs<Q>, RequiredKeys<Q>> };
type Outputs<Q> = { readonly [K in keyof Q]: Q[K] extends QueryCodec<never, infer O> ? O : never };
type Target<E> = E extends Signature
  ? E['path'] extends '**'
    ? never
    : { readonly routeId: E['id']; readonly fragment?: string } & ([E['params']] extends [never]
        ? { readonly params?: never }
        : { readonly params: Readonly<Record<E['params'], string>> }) &
        NavigationQuery<E['query']>
  : never;

/** Typed navigation inputs for this tree, including inherited path parameters and query codecs.
 * @typeParam Routes - The application's root declarations.
 */
export type RouteTarget<Routes extends readonly RouteDefinition[]> = Target<Entry<Routes[number]>>;

/** Read-only view of decoded query fields on a route snapshot. */
export interface QueryParamMap {
  /** First raw decoded value, or null if absent.
   * @param name - Ordinary query parameter name.
   */
  get(name: string): string | null;
  /** All raw decoded values for one name in their original relative order.
   * @param name - Ordinary query parameter name.
   */
  getAll(name: string): readonly string[];
}

/** One recognized route instance in a candidate plan.
 * @typeParam Params - Decoded inherited path parameter fields.
 * @typeParam Query - Validated values produced by codecs visible to this route.
 */
export interface RouteMatch<
  Params = Readonly<Record<string, string>>,
  Query = Readonly<Record<string, unknown>>,
> {
  /** Original declaration, including its separate optional renderer loader. */
  readonly route: RouteDefinition;
  /** Full trail through this instance, including pathless and named edges. */
  readonly trail: OwnerTrail;
  /** Root, placement and consumed path identity used to distinguish business entities. */
  readonly instanceKey: string;
  /** Decoded path parameter values from this route and its ancestors. */
  readonly params: Params;
  /** Raw repeated values from the navigation URL. */
  readonly queryParamMap: QueryParamMap;
  /** Browser fragment for this attempt, or null on an HTTP document/data request. */
  readonly fragment: string | null;
  /** Parsed query values available on this route. */
  readonly queryParams: Query;
}

/** All saved or explicitly authored IDs, including wildcard and named branches.
 * @typeParam Routes - Route declarations containing the candidate IDs.
 */
export type RouteId<Routes extends readonly RouteDefinition[]> = Entry<Routes[number]>['id'];
type ForId<Routes extends readonly RouteDefinition[], Key extends string> = Extract<
  Entry<Routes[number]>,
  { id: Key }
>;
type SpecificMatch<E> = E extends Signature
  ? RouteMatch<Readonly<Record<E['params'], string>>, Outputs<E['query']>>
  : never;

/** Route-specific match with inherited decoded parameters and codec outputs.
 * @typeParam Routes - Route tree for the current application.
 * @typeParam Key - Route whose own or inherited contract to read.
 */
export type RouteMatchFor<
  Routes extends readonly RouteDefinition[],
  Key extends RouteId<Routes>,
> = SpecificMatch<ForId<Routes, Key>>;

/** A fully recognized candidate. Reading a plan never commits navigation.
 * @typeParam Routes - Root declarations giving the plan its typed lookup contract.
 */
export interface RoutePlan<Routes extends readonly RouteDefinition[]> {
  /** Caller-specified router root identity. */
  readonly rootId: string;
  /** Decoded URL including ordinary repeated query values and all named assignments. */
  readonly url: RouteUrl;
  /** Canonical root-relative URL for the complete plan. */
  readonly href: string;
  /** Matches in primary-ancestor order followed by named branches in canonical order. */
  readonly matches: readonly RouteMatch[];
  /** Find a matched ID in this candidate.
   * @typeParam Key - Known route ID to locate.
   * @param id - Stable declaration ID.
   * @returns Typed match when this route is active in the candidate.
   */
  get<Key extends RouteId<Routes>>(id: Key): RouteMatchFor<Routes, Key> | undefined;
}

/** Static root identity and optional lazy-route hints for cold ID-based URL construction. */
export interface RouterOptions {
  /** Stable identity of this application's router root across a matching SSR/hydration pair. */
  readonly rootId: string;
  /** Map each known lazy target to its enclosing lazy declaration IDs, outermost first. */
  readonly lazyAncestors?: Readonly<Record<string, readonly string[]>>;
  /** Compiler-validated patterns from the generated `routeTable` export (ADR-23). Declarations it
   * does not list, or whose path changed since generation, are validated at run time. */
  readonly routeTable?: RouteTable;
}

/** Route patterns the compiler split and validated ahead of time. */
export interface RouteTable {
  /** Table format. The router ignores a table whose format it does not know. */
  readonly format: number;
  /** Local path segments by route ID. */
  readonly patterns: Readonly<Record<string, readonly string[]>>;
}

/** Headless URL recognition and construction bound to one route tree.
 * @typeParam Routes - Root declarations providing route ID, inherited parameter and query types.
 */
export interface RouteMatcher<Routes extends readonly RouteDefinition[]> {
  /** Match a complete URL without importing route components or committing state.
   * @param href - Raw root-relative URL.
   * @param options - Optional policy for approving prefixes before loading child definitions.
   * @returns All matched route instances and decoded data, or rejects with a RouteError.
   */
  recognize(href: string, options?: RecognitionOptions): Promise<RoutePlan<Routes>>;
  /** Construct an absolute root-relative link by stable route ID.
   * @param target - Route-specific inherited parameters and typed query inputs.
   * @param validate - Verify structural recognition by default. A navigation pipeline can defer validation to guarded recognition.
   * @returns A canonical URL. Cold lazy targets require a static ancestor hint.
   */
  href(target: RouteTarget<Routes>, validate?: boolean): Promise<string>;
  /** Import lazy definitions and components for one URL without guards, injectors, dialogs or commits.
   * Routes declaring canMatch stop prefetching, since an import cannot prove a future guard passes.
   * @param href - Raw root-relative URL.
   * @returns Settles after imports; rejects with a RouteError, and a later attempt retries failed imports.
   */
  prefetch(href: string): Promise<void>;
  /** Merge typed changes into an active route while preserving other raw keys and outlets.
   * @typeParam Key - Active route that owns or inherits the changed fields.
   * @param plan - Recognized plan from this matcher.
   * @param id - Active declaration ID.
   * @param values - Query inputs to encode, leaving omitted keys unchanged.
   * @param remove - Optional fields to remove explicitly.
   * @returns Canonical URL validated against every active branch.
   */
  queryHref<Key extends RouteId<Routes>>(
    plan: RoutePlan<Routes>,
    id: Key,
    values: Partial<Inputs<ForId<Routes, NoInfer<Key>>['query']>>,
    remove?: readonly Exclude<
      keyof ForId<Routes, NoInfer<Key>>['query'],
      RequiredKeys<ForId<Routes, NoInfer<Key>>['query']>
    >[],
  ): Promise<string>;
  /** Apply a named outlet edit relative to a recognized owner, preserving sibling branches.
   * @param plan - Candidate supplying the existing URL and owner identities.
   * @param owner - An instance from this same plan, or null for this router's root.
   * @param name - Local named outlet.
   * @param segments - New decoded path, an empty path for its index, or null to close the subtree.
   * @returns A canonical URL after validating the resulting plan.
   */
  outletHref(
    plan: RoutePlan<Routes>,
    owner: RouteMatch | null,
    name: string,
    segments: readonly string[] | null,
  ): Promise<string>;
}

// The implementation consumes already typechecked inputs, but also validates untyped JS callers.
export interface RuntimeTarget {
  routeId: string;
  params?: Readonly<Record<string, string>>;
  query?: Readonly<Record<string, unknown>>;
  fragment?: string;
}
export type QueryMap = ReadonlyMap<string, QueryCodec<unknown, unknown>>;
