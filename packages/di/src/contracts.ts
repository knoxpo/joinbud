declare const valueType: unique symbol;

/**
 * Identifies a dependency by object identity and carries its TypeScript value type.
 * @typeParam T - Value returned by resolving this key.
 */
export interface Token<T> {
  /** Human-readable name included in lookup and cycle diagnostics. */
  readonly name: string;
  /** True when the token resolves a collection of ordered provider contributions. */
  readonly multi: boolean;
  /** Type witness for the resolved value, absent at runtime. */
  readonly [valueType]?: T;
}

/**
 * Defines a lazily constructed closure service.
 * @typeParam T - Value returned by the service factory.
 */
export interface Service<T> extends Token<T> {
  /** Pure synchronous constructor, evaluated under the selected provider owner. */
  readonly factory: () => T;
  /** Root binds lazily per application; null requires an explicit registration. */
  readonly providedIn: 'root' | null;
}

/** Establishes a display name and default binding for a service descriptor. */
export interface ServiceOptions {
  /** Display name for resolution failures and diagnostic paths. */
  name: string;
  /** Optional per-application root binding. The default is explicit provision. */
  providedIn?: 'root' | null;
}

/** Contributes a borrowed value without assuming its disposal obligations. */
interface ValueProvider {
  /** Dependency key receiving this value. */
  provide: Token<unknown>;
  /** Borrowed value returned unchanged. */
  useValue: unknown;
  /** Marks one ordered contribution to a collection token. */
  multi?: boolean;
}

/** Contributes a cached value built within its owning injector. */
interface FactoryProvider {
  /** Dependency key receiving the factory output. */
  provide: Token<unknown>;
  /** Synchronous, pure constructor. */
  useFactory: () => unknown;
  /** Marks one ordered contribution to a collection token. */
  multi?: boolean;
}

/** Resolves an existing binding in this provider owner's context. */
interface AliasProvider {
  /** Alias key through which to request the value. */
  provide: Token<unknown>;
  /** Target whose identity and lifecycle are preserved. */
  useExisting: Token<unknown>;
  /** Marks one ordered contribution to a collection token. */
  multi?: boolean;
}

/** Replaces an earlier single provider explicitly. */
interface ProviderOverride<P extends ProviderDefinition = ProviderDefinition> {
  /** Registration that supersedes the earlier binding for its key. */
  readonly replacement: P;
}

/** Supported provider forms before an explicit replacement is applied. */
export type ProviderDefinition = ValueProvider | FactoryProvider | AliasProvider | Service<unknown>;

/** A provider registration accepted by root and child injectors. */
export type Provider = ProviderDefinition | ProviderOverride;

type TokenValue<K> = K extends Token<infer T> ? T : never;
type ProvidedValue<P> = P extends { useValue: infer V }
  ? V
  : P extends { useFactory: () => infer V }
    ? V
    : P extends { useExisting: infer K }
      ? TokenValue<K>
      : never;
type ExpectedValue<P, K> = P extends { multi: true }
  ? TokenValue<K> extends readonly (infer V)[]
    ? V
    : never
  : TokenValue<K>;
type Checked<P> =
  P extends ProviderOverride<infer R>
    ? ProviderOverride<R & Checked<R>>
    : P extends { provide: infer K }
      ? [ProvidedValue<P>] extends [ExpectedValue<P, K>]
        ? P
        : never
      : P;
type CheckedProviders<P extends readonly Provider[]> = { [K in keyof P]: Checked<P[K]> };

/**
 * Initial registrations for one independent injector boundary.
 * @typeParam P - Inferred registrations, checked against their individual token value types.
 */
export interface InjectorOptions<P extends readonly Provider[] = readonly Provider[]> {
  /** Providers considered in order. Duplicate single providers require explicit replacement. */
  providers?: P & NoInfer<CheckedProviders<P>>;
  /** Receives failures from effects owned by this injector's services. Children inherit it. */
  onError?: (error: unknown) => void;
}

/** Controls where resolution starts, how far it walks, and how misses are reported. */
export interface LookupOptions {
  /** Return undefined for a missing binding. Factory and configuration errors still propagate. */
  optional?: boolean;
  /** Consult only the requesting injector. */
  self?: boolean;
  /** Begin lookup at the parent of the requesting injector. */
  skipSelf?: boolean;
  /** Combine multi contributions from all visible ancestors, with root contributions first. */
  includeParent?: boolean;
}

/** Resolves typed tokens within an explicit ownership context. */
export interface Resolver {
  /**
   * Resolve a required dependency or throw with the missing key.
   * @typeParam T - Value associated with the token.
   * @param key - Identity to look up.
   * @param options - Optional scope restrictions for a required lookup.
   * @returns The resolved value.
   */
  get<T>(key: Token<T>, options?: LookupOptions & { optional?: false }): T;
  /**
   * Resolve a dependency with a dynamic or optional missing-value policy.
   * @typeParam T - Value associated with the token.
   * @param key - Identity to look up.
   * @param options - Lookup scope and optional policy.
   * @returns The value or undefined on an optional miss.
   */
  get<T>(key: Token<T>, options: LookupOptions): T | undefined;
}

/** A consumer's speculative set of values, with explicit publication or release. */
export interface Resolution extends Resolver {
  /** Publish staged entries in dependency order and activate entries owned by active injectors. */
  commit(): void;
  /** Release this consumer's candidates without activating them. Idempotent. */
  discard(): void;
}

/** Owns cached service instances, explicit transients and child injector lifetimes. */
export interface Injector extends Resolver {
  /**
   * Allocate an inactive child that can override or inherit bindings.
   * @typeParam P - Inferred provider registrations for this child.
   * @param options - Registrations local to the child.
   * @returns An independently activatable injector.
   */
  createChild<const P extends readonly Provider[] = readonly Provider[]>(
    options?: InjectorOptions<P>,
  ): Injector;
  /** Start an unpublished consumer resolution. */
  beginResolution(): Resolution;
  /**
   * Construct a fresh instance owned by this injector, including its final cleanup.
   * @typeParam T - Service value.
   * @param descriptor - Service to construct independently of its cached binding.
   * @returns A newly constructed, owner-managed value.
   */
  construct<T>(descriptor: Service<T>): T;
  /** Activate committed services; repeating activation is idempotent. */
  activate(): void;
  /** Deactivate this owner's services in reverse order, retaining their values. */
  deactivate(): void;
  /** Dispose committed descendants and owned services; repeat calls have no effect. */
  dispose(): void;
}

/**
 * Create a key for a single value.
 * @typeParam T - Value returned by lookup.
 * @param name - Name for human-readable errors.
 * @returns An immutable identity unique to this call.
 */
export function token<T>(name: string): Token<T>;
/**
 * Create a key for an ordered collection of contributions.
 * @typeParam T - Value supplied by each multi provider.
 * @param name - Name for human-readable errors.
 * @param options - Enables multi-provider collection.
 * @returns An immutable key for a readonly array of contributions.
 */
export function token<T>(name: string, options: { multi: true }): Token<readonly T[]>;
export function token(name: string, options?: { multi: true }): Token<unknown> {
  return Object.freeze({ name, multi: options?.multi ?? false });
}

/**
 * Define a service without invoking its factory.
 * @typeParam T - Factory result type.
 * @param factory - Synchronous constructor to invoke under the binding owner.
 * @param options - Human-readable name and implicit root binding policy.
 * @returns The immutable typed service descriptor.
 */
export function service<T>(factory: () => T, options: ServiceOptions): Service<T> {
  return Object.freeze({
    factory,
    name: options.name,
    providedIn: options.providedIn ?? null,
    multi: false,
  });
}

/**
 * Explicitly replace a single provider in the same configuration.
 * @typeParam P - Replacement registration with its specific dependency key.
 * @param provider - Replacement registration.
 * @returns A provider entry recognized as a deliberate override.
 */
export function override<const P extends ProviderDefinition>(
  provider: P & NoInfer<Checked<P>>,
): ProviderOverride<P> {
  return Object.freeze({ replacement: provider });
}
