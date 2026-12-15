import type { Injector, Provider, Resolver } from '@joinbud/di';
import type { LocationAdapter } from './location.js';
import type { RouteDefinition, RouteMatch, RoutePlan, RouteTarget } from './model.js';
import type { RouteDataLoader } from './transfer.js';

/** Values already resolved for one route. Resolver names are literal keys. */
export type ResolvedData = Readonly<Record<string, unknown>>;
/** A guard may allow, deny or return a redirect that the caller can follow explicitly. */
export type GuardDecision = boolean | { readonly redirectTo: string };
/** Context for candidate recognition, entry, and resolution.
 * @typeParam Match - Route-specific typed parameter and query view.
 */
export interface EntryContext<Match extends RouteMatch = RouteMatch> {
  /** Immutable snapshot for the candidate route being evaluated. */
  readonly route: Match;
  /** Lookup scoped to the candidate route or the ancestor declaring a child policy. */
  readonly injector: Resolver;
  /** Aborted on cancellation, supersession, request abort or navigation disposal. */
  readonly abortSignal: AbortSignal;
  /** Immediate parent's resolved data, available in resolution after entry checks. */
  readonly parentData: ResolvedData;
  /** Ancestor whose child guard is running. Other policy stages omit this value. */
  readonly policyOwner?: RouteMatch;
}

/** Committed state for one route instance, retained until successful navigation retires its owner. */
export interface ActiveRoute {
  /** Selected renderer staged before committing this snapshot. */
  readonly component?: unknown;
  /** Matched committed parameters, query and placement. */
  readonly match: RouteMatch;
  /** Route-owned injector used by mounted consumers. */
  readonly injector: Injector;
  /** Resolved data for this committed snapshot. */
  readonly data: ResolvedData;
}

/** Leave checks use the current route and data, with the pending destination supplied separately.
 * @typeParam Match - Typed snapshot of the currently committed route.
 * @typeParam Routes - Application tree available for candidate destination lookups.
 */
export interface LeaveContext<
  Match extends RouteMatch = RouteMatch,
  Routes extends readonly RouteDefinition[] = readonly RouteDefinition[],
> {
  /** Current committed route's match. */
  readonly current: Match;
  /** Data belonging to current, including edits only if explicitly stored by the application. */
  readonly data: ResolvedData;
  /** Immutable proposed plan, distinct from the currently committed route. */
  readonly to: RoutePlan<Routes>;
  /** Lookup rooted in the exiting route, where dirty-form services live. */
  readonly injector: Resolver;
  /** Cancellation signal for this leave decision. */
  readonly abortSignal: AbortSignal;
}

/** Candidate-stage policy callback, synchronous or asynchronous.
 * @typeParam Match - Match contract for this policy's route.
 */
export type EntryGuard<Match extends RouteMatch = RouteMatch> = {
  /** Decide whether this attempt may continue.
   * @param context - Immutable candidate values and the attempt's lookup and cancellation handles.
   * @returns Authorization, denial or an explicit redirect.
   */
  evaluate(context: EntryContext<Match>): GuardDecision | Promise<GuardDecision>;
}['evaluate'];
/** Callback evaluated against the exiting route's retained state.
 * @typeParam Match - Match for the current route.
 * @typeParam Routes - Application tree for typed destination lookup.
 */
export type LeaveGuard<
  Match extends RouteMatch = RouteMatch,
  Routes extends readonly RouteDefinition[] = readonly RouteDefinition[],
> = {
  /** Allow, deny or redirect before retiring the current owner.
   * @param context - Committed match, retained injector, separate destination and cancellation signal.
   */
  evaluate(context: LeaveContext<Match, Routes>): GuardDecision | Promise<GuardDecision>;
}['evaluate'];
/** Return data for one resolver key after authorization. Parent resolver data is available.
 * @typeParam Match - Match contract for this resolver's route.
 * @typeParam Value - Value made available in the committed frame's data.
 */
export type RouteResolver<Match extends RouteMatch = RouteMatch, Value = unknown> = {
  /** Resolve a value for one candidate route.
   * @param context - Validated route and data from the immediate resolved parent.
   * @returns Data held until successful navigation publication.
   */
  evaluate(context: EntryContext<Match>): Value | Promise<Value>;
}['evaluate'];

/** Provider, guard, and resolver declaration fields shared by explicit and generated routes. */
export interface RoutePolicies {
  /** Generated browser manifests with server policies require an authoritative data endpoint for navigation. */
  readonly requiresRouteData?: boolean;
  /** Mark a route with a required client-only entry decision. The initial server host reports a configuration error for this route. */
  readonly entryEnvironment?: 'shared' | 'client';
  /** Local dependencies. A changed route identity receives a distinct child injector. */
  readonly providers?: readonly Provider[];
  /** Before loading child definitions, false skips this candidate and allows a sibling match. */
  readonly canMatch?: readonly EntryGuard[];
  /** Run against the candidate route before any resolver is allowed to execute. */
  readonly canActivate?: readonly EntryGuard[];
  /** Evaluate descendants from this ancestor's policy injector. */
  readonly canActivateChild?: readonly EntryGuard[];
  /** Deepest departing committed routes decide first. A denial preserves current owners and data. */
  readonly canDeactivate?: readonly LeaveGuard[];
  /** Critical data. A route's entries start together after every entry check passes and settle as one group;
   * parent groups settle before child groups start. Output remains private until commit. Deferred work belongs
   * to route-owned providers instead, and is never placed in a frame's data.
   */
  readonly resolve?: Readonly<Record<string, RouteResolver>>;
}

/** Hook for recognition policy. Direct headless matching can omit it for structural analysis. */
export interface RecognitionOptions {
  /** Evaluate a structurally matching prefix before importing children.
   * @param route - Recognized ancestor parameters, query, placement and identity.
   * @returns False to try the next declared candidate.
   */
  readonly allow?: (route: RouteMatch) => boolean | Promise<boolean>;
}

/** Navigation's immutable published state. There is no active snapshot until the first commit.
 * @typeParam Routes - Root declarations and their typed lookup surface.
 */
export interface NavigationSnapshot<Routes extends readonly RouteDefinition[]> {
  /** Complete recognized URL and route tree. */
  readonly plan: RoutePlan<Routes>;
  /** Route-owned frames in dependency order, accessible by match.instanceKey. */
  readonly routes: ReadonlyMap<string, ActiveRoute>;
}

/** Outcome of a navigation request; rejected promises represent failed imports, resolvers or input.
 * @typeParam Routes - Route declarations used by the owned navigation.
 */
export type NavigationResult<Routes extends readonly RouteDefinition[]> =
  | { readonly status: 'committed'; readonly snapshot: NavigationSnapshot<Routes> }
  | { readonly status: 'denied' | 'superseded' | 'cancelled' | 'route-match-conflict' }
  | { readonly status: 'redirect'; readonly href: string }
  | { readonly status: 'redirect-loop'; readonly href: string };

/** Browser or request-specific owner for one independent navigation pipeline. */
export interface NavigationOptions {
  /** Saved contract generation used for guarded server data requests. */
  readonly generation?: string;
  /** Cancel pending and future attempts when this manifest expires, retaining the committed draft. */
  readonly generationSignal?: AbortSignal;
  /** Server mode disallows required client-only entry decisions. Client is the default. */
  readonly environment?: 'client' | 'server';
  /** Optional authenticated data endpoint used after client guards and before client resolvers. */
  readonly loadData?: RouteDataLoader;
  /** Root injector, owned and disposed by the caller. */
  readonly injector: Injector;
  /** Optional history adapter. Servers omit it. */
  readonly location?: LocationAdapter;
  /** Receive history recovery errors and errors thrown by publication subscribers or finalizers.
   * Without it they go to the page's global error event, or are logged where no document exists. */
  readonly onHistoryError?: (error: unknown) => void;
}

/** Per-attempt settings, including the expected server branch plan for guarded data requests. */
export interface NavigateOptions {
  /** Abort this attempt with its originating request. */
  readonly abortSignal?: AbortSignal;
  /** Browser push, replace or no history write. Defaults to push. */
  readonly history?: 'push' | 'replace' | 'none';
  /** Expected route instance keys, in recognized order, checked before resolving protected data. */
  readonly expectedPlan?: readonly string[];
  /** Expected router root for guarded server resolution. */
  readonly expectedRootId?: string;
  /** Client generation required before critical server resolution. */
  readonly expectedGeneration?: string;
  /** Rerun entry checks and resolvers of retained routes whose path parameters and declared query
   * values are unchanged. Defaults to true for a same-URL navigation and false otherwise (ROUTE-21).
   */
  readonly revalidate?: boolean;
  /** Redirects to follow before settling. Defaults to 0, which returns the first redirect to the caller.
   * A repeated target or exceeding this bound settles as `redirect-loop` with the offending href;
   * a newer navigation stops following with `superseded`.
   */
  readonly maxRedirects?: number;
}

/** Inputs for one cancellable leave-confirmation operation. */
export interface ConfirmLeaveOptions {
  /** Plain text explaining the pending navigation decision. */
  readonly message: string;
  /** Cancels this dialog operation when its navigation is abandoned or superseded. */
  readonly abortSignal: AbortSignal;
}

/** Application-provided asynchronous confirmation UI, registered under `LEAVE_CONFIRMATION`. */
export interface LeaveConfirmation {
  /** Ask whether to continue evaluating a navigation away from unsaved work.
   * @param options - Message and the leave guard's cancellation signal.
   * @returns True for Leave; false for Stay, dismissal or cancellation. Never stays pending after abort.
   */
  confirm(options: ConfirmLeaveOptions): Promise<boolean>;
}

/** Opens one dialog for a single confirmation operation. */
export type LeaveDialogOpener = {
  /** Show a dialog that reports the user's answer through `settle`.
   * @param options - Message and cancellation signal for this operation.
   * @param settle - Report Leave (true), Stay or dismissal (false). Calls after settlement are ignored.
   * @returns A function closing only this operation's dialog. It runs exactly once per opened dialog.
   */
  open(options: ConfirmLeaveOptions, settle: (allowed: boolean) => void): () => void;
}['open'];

/** Browser or request-local navigation with cancellation, ordered policies and retained DI owners.
 * @typeParam Routes - Route declarations accepted by typed navigation.
 */
export interface Navigation<Routes extends readonly RouteDefinition[]> {
  /** Read the last accepted state. */
  current(): NavigationSnapshot<Routes> | undefined;
  /** Observe committed changes only.
   * @param listener - Callback notified after publishing the new snapshot.
   * @returns An idempotent unsubscribe function.
   */
  subscribe(listener: () => void): () => void;
  /** Begin a navigation and supersede any previous in-flight attempt.
   * Navigating to an already committed route instance reuses its owner and skips its leave checks, while
   * its entry checks and resolvers rerun as an explicit revalidation. A push to the committed href adds no history entry.
   * @param target - Typed route target or root-relative URL.
   * @param options - Cancellation, history and optional expected-plan policy.
   * @returns The explicit outcome of this attempt.
   */
  navigate(
    target: RouteTarget<Routes> | string,
    options?: NavigateOptions,
  ): Promise<NavigationResult<Routes>>;
  /** Restore an initial server snapshot only after verifying URL, generation, root and shared recognition.
   * @param transfer - Unknown JSON from the original document, validated before use.
   * @param generation - Client manifest generation.
   * @param href - Initial client location including any browser-only fragment.
   * @returns Committed state or an explicit match conflict. No data request or page resolver is repeated.
   */
  hydrate(transfer: unknown, generation: string, href: string): Promise<NavigationResult<Routes>>;
  /** Lease an active frame while its mounted UI needs its services, including ancestor owners.
   * @param instanceKey - Identity from the snapshot used for rendering.
   * @param snapshot - Snapshot that supplied this key. Defaults to current.
   * @returns An idempotent function releasing activation and deferred retirement.
   */
  retain(instanceKey: string, snapshot?: NavigationSnapshot<Routes>): () => void;
  /** Cancel pending work, unsubscribe history and release unleased route owners. */
  dispose(): void;
}
