import { createReactiveScope, type ReactiveScope } from '@joinbud/signals';
import type {
  Injector,
  InjectorOptions,
  LookupOptions,
  Provider,
  ProviderDefinition,
  Resolution,
  Service,
  Token,
} from './contracts.js';

export {
  type Injector,
  type InjectorOptions,
  type LookupOptions,
  override,
  type Provider,
  type ProviderDefinition,
  type Resolution,
  type Resolver,
  type Service,
  type ServiceOptions,
  service,
  type Token,
  token,
} from './contracts.js';
export { injectable, serviceOf } from './injectable.js';

interface Binding {
  key: Token<unknown>;
  owner: Owner;
  build: (draft: Draft) => unknown;
  value?: Entry;
  candidate?: WeakRef<Entry>;
  composed?: Binding;
  transient?: boolean;
}

interface Entry {
  binding: Binding;
  scope: ReactiveScope;
  value: unknown;
  deps: Set<Entry>;
  consumers: Set<WeakRef<Draft>>;
  valid: boolean;
}

interface Owner {
  parent?: Owner;
  onError?: (error: unknown) => void;
  bindings: Map<Token<unknown>, Binding>;
  roots: WeakMap<Token<unknown>, Binding>;
  acquired: Set<Entry>;
  children: Set<Owner>;
  state: 'inactive' | 'active' | 'disposed';
  publishing: boolean;
  api: Injector;
}

interface Context {
  owner: Owner;
  draft?: Draft;
  scope?: ReactiveScope;
}

let current: Context | undefined;
const owners = new WeakMap<Injector, Owner>();

function context<T>(next: Context | undefined, fn: () => T): T {
  const previous = current;
  current = next;
  try {
    return fn();
  } finally {
    current = previous;
  }
}

function fail(errors: unknown[]) {
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, 'Injector operations failed');
}

function settle(actions: Iterable<() => void>, errors: unknown[] = []) {
  for (const action of actions) {
    try {
      action();
    } catch (error) {
      errors.push(error);
    }
  }
  fail(errors);
}

function check(owner: Owner | undefined) {
  for (let cursor = owner; cursor; cursor = cursor.parent) {
    if (cursor.state === 'disposed') throw new Error('Injector has been disposed');
    if (cursor.publishing) throw new Error('Reentrant injector publication');
  }
}

// Keep the ancestor chain stable while activation or deactivation invokes
// user code. A callback cannot dispose the parent of a partially published child.
function duringPublication(owners: Iterable<Owner>, work: () => void) {
  const participants = new Set<Owner>();
  for (const owner of owners) {
    check(owner);
    for (let cursor: Owner | undefined = owner; cursor; cursor = cursor.parent)
      participants.add(cursor);
  }
  for (const owner of participants) owner.publishing = true;
  try {
    work();
  } finally {
    for (const owner of participants) owner.publishing = false;
  }
}

function attach(owner: Owner) {
  if (owner.parent && !owner.parent.children.has(owner)) {
    attach(owner.parent);
    owner.parent.children.add(owner);
  }
}

function isService(key: Token<unknown>): key is Service<unknown> {
  return 'factory' in key && 'providedIn' in key && typeof key.factory === 'function';
}

function definitions(options: InjectorOptions, owner: Owner) {
  const groups = new Map<Token<unknown>, ProviderDefinition[]>();
  for (const provider of options.providers ?? []) {
    const replacing = 'replacement' in provider;
    const definition = replacing ? provider.replacement : provider;
    const key = 'provide' in definition ? definition.provide : definition;
    const multi = 'provide' in definition && definition.multi === true;
    if (key.multi !== multi)
      throw new Error(`Cannot mix single and multi providers for ${key.name}`);
    if (replacing && multi) throw new Error(`Cannot override a multi contribution: ${key.name}`);
    const existing = groups.get(key);
    if (existing && !replacing && !multi) throw new Error(`Duplicate provider: ${key.name}`);
    if ('provide' in definition) {
      const forms = ['useValue', 'useFactory', 'useExisting'].filter((field) =>
        Object.hasOwn(definition, field),
      );
      if (forms.length !== 1) throw new Error(`Choose one provider form for ${key.name}`);
    }
    const snapshot = 'provide' in definition ? { ...definition } : definition;
    if (existing && multi) existing.push(snapshot);
    else groups.set(key, [snapshot]);
  }
  for (const [key, providers] of groups) {
    owner.bindings.set(key, {
      key,
      owner,
      build(draft) {
        const make = (provider: ProviderDefinition) => {
          if ('useValue' in provider) return provider.useValue;
          if ('useExisting' in provider) return draft.lookup(owner, provider.useExisting);
          return factory('useFactory' in provider ? provider.useFactory : provider.factory);
        };
        return key.multi ? Object.freeze(providers.map(make)) : make(providers[0]);
      },
    });
  }
}

function factory<T>(fn: () => T): T {
  const value = fn();
  if (value != null && typeof (value as { then?: unknown }).then === 'function')
    throw new Error('Service factories must be synchronous');
  return value;
}

function local(owner: Owner, key: Token<unknown>): Binding | undefined {
  const explicit = owner.bindings.get(key);
  if (explicit || owner.parent || !isService(key) || key.providedIn !== 'root') return explicit;
  let binding = owner.roots.get(key);
  if (!binding) {
    binding = { owner, key, build: () => factory(key.factory) };
    owner.roots.set(key, binding);
  }
  return binding;
}

function lookupBinding(
  start: Owner,
  key: Token<unknown>,
  options: LookupOptions,
): Binding | undefined {
  if (options.self && options.skipSelf) throw new Error('self and skipSelf cannot be combined');
  if (options.includeParent && (!key.multi || options.self))
    throw new Error('includeParent requires a multi token and ancestor lookup');
  for (
    let cursor: Owner | undefined = options.skipSelf ? start.parent : start;
    cursor;
    cursor = cursor.parent
  ) {
    const binding = local(cursor, key);
    if (binding) {
      if (!options.includeParent || !cursor.parent) return binding;
      const parent = cursor.parent;
      binding.composed ??= {
        owner: cursor,
        key,
        build(draft) {
          const inherited = draft.lookup(parent, key, { includeParent: true, optional: true }) as
            | readonly unknown[]
            | undefined;
          const own = draft.read(binding).value as readonly unknown[];
          return inherited ? Object.freeze([...inherited, ...own]) : own;
        },
      };
      return binding.composed;
    }
    if (options.self) break;
  }
  return undefined;
}

function release(entry: Entry, consumer: WeakRef<Draft>) {
  entry.consumers.delete(consumer);
  if (entry.binding.value === entry || !entry.valid) return;
  for (const weak of entry.consumers) if (!weak.deref()) entry.consumers.delete(weak);
  if (entry.consumers.size) return;
  entry.valid = false;
  if (entry.binding.candidate?.deref() === entry) entry.binding.candidate = undefined;
  context(undefined, () => entry.scope.dispose());
}

class Draft implements Resolution {
  private entries = new Set<Entry>();
  private frames: { binding: Binding; deps: Set<Entry> }[] = [];
  private state: 'open' | 'publishing' | 'committed' | 'discarded' = 'open';
  private ref = new WeakRef(this);
  private owner: Owner;
  constructor(owner: Owner) {
    this.owner = owner;
  }

  run<T>(fn: () => T): T {
    this.assertOpen();
    return context({ owner: this.owner, draft: this }, fn);
  }
  private assertOpen() {
    if (this.state !== 'open') throw new Error('Resolution is closed');
    check(this.owner);
  }

  get<T>(key: Token<T>, options: LookupOptions = {}): T {
    this.assertOpen();
    return this.lookup(this.owner, key, options) as T;
  }

  lookup(owner: Owner, key: Token<unknown>, options: LookupOptions = {}): unknown {
    check(owner);
    const binding = lookupBinding(owner, key, options);
    if (binding) return this.read(binding).value;
    if (!options.optional) {
      const fix = isService(key)
        ? "list it in the providers of this injector or an ancestor, or give it providedIn: 'root'"
        : 'provide a value for this token in this injector or an ancestor';
      throw new Error(`Missing provider: ${key.name}. To fix it, ${fix}.`);
    }
    return undefined;
  }

  private retain(entry: Entry) {
    if (!entry.valid) throw new Error('Resolution candidate expired');
    if (entry.binding.value === entry || this.entries.has(entry)) return;
    // Another draft may have assembled this graph. Acquire its dependencies
    // first so that either consumer can commit the same candidate safely.
    for (const dep of entry.deps) this.retain(dep);
    entry.consumers.add(this.ref);
    this.entries.add(entry);
  }

  read(binding: Binding): Entry {
    this.assertOpen();
    let entry = binding.value ?? binding.candidate?.deref();
    if (!entry?.valid) {
      const cycle = this.frames.findIndex(
        ({ binding: other }) =>
          other === binding ||
          (binding.transient &&
            other.transient &&
            other.owner === binding.owner &&
            other.key === binding.key),
      );
      if (cycle >= 0)
        throw new Error(
          `Injection cycle: ${[...this.frames.slice(cycle).map((frame) => frame.binding.key.name), binding.key.name].join(' -> ')}`,
        );
      const before = this.entries.size;
      const frame = { binding, deps: new Set<Entry>() };
      const scope = createReactiveScope({ onError: binding.owner.onError });
      this.frames.push(frame);
      try {
        const value = context({ owner: binding.owner, draft: this, scope }, () =>
          scope.run(() => binding.build(this)),
        );
        entry = { binding, scope, value, deps: frame.deps, consumers: new Set(), valid: true };
        binding.candidate = new WeakRef(entry);
      } catch (error) {
        // A parent factory may catch this failure. Release only candidates
        // first acquired by the failed branch, before the parent can commit.
        const additions = [...this.entries].slice(before).reverse();
        settle(
          [
            () => context(undefined, () => scope.dispose()),
            ...additions.map((dep) => () => {
              this.entries.delete(dep);
              release(dep, this.ref);
            }),
          ],
          [error],
        );
        throw error;
      } finally {
        this.frames.pop();
      }
    }
    this.retain(entry);
    this.frames.at(-1)?.deps.add(entry);
    return entry;
  }

  commit() {
    if (this.state === 'committed') return;
    try {
      this.assertOpen();
    } catch (error) {
      // The owner was disposed first. Release the candidates this draft still holds.
      this.discard();
      throw error;
    }
    const additions = [...this.entries].filter((entry) => entry.binding.value !== entry);
    this.state = 'publishing';
    try {
      duringPublication(
        additions.map((entry) => entry.binding.owner),
        () => {
          if (additions.some((entry) => !entry.valid))
            throw new Error('Resolution candidate expired');
          // Only publish the complete graph after every activation succeeds.
          const started: Entry[] = [];
          try {
            for (const entry of additions) {
              if (entry.binding.owner.state === 'active') {
                context(undefined, () => entry.scope.activate());
                started.push(entry);
              }
            }
          } catch (error) {
            settle(
              started
                .reverse()
                .map((entry) => () => context(undefined, () => entry.scope.deactivate())),
              [error],
            );
          }
          for (const entry of additions) {
            const { binding } = entry;
            attach(binding.owner);
            binding.value = entry;
            binding.candidate = undefined;
            binding.owner.acquired.add(entry);
          }
        },
      );
      this.state = 'committed';
    } catch (error) {
      this.state = 'open';
      settle([() => this.discard()], [error]);
    } finally {
      if (this.state === 'committed') {
        for (const entry of this.entries) entry.consumers.delete(this.ref);
        this.entries.clear();
      }
    }
  }

  discard() {
    if (this.state === 'publishing') throw new Error('Reentrant resolution publication');
    if (this.state !== 'open') return;
    this.state = 'discarded';
    const pending = [...this.entries].reverse();
    this.entries.clear();
    settle(pending.map((entry) => () => release(entry, this.ref)));
  }
}

function perform<T>(owner: Owner, resolve: (draft: Draft) => T): T {
  check(owner);
  if (current?.draft) return resolve(current.draft);
  const draft = new Draft(owner);
  try {
    const value = resolve(draft);
    draft.commit();
    return value;
  } catch (error) {
    settle([() => draft.discard()], [error]);
    throw error;
  }
}

function makeInjector(options: InjectorOptions, parent?: Owner): Injector {
  check(parent);
  const api: Injector = {
    get<T>(key: Token<T>, options: LookupOptions = {}) {
      return perform(owner, (draft) => draft.lookup(owner, key, options)) as T;
    },
    createChild(options = {}) {
      return makeInjector(options, owner);
    },
    beginResolution() {
      check(owner);
      return new Draft(owner);
    },
    construct<T>(descriptor: Service<T>) {
      return perform(
        owner,
        (draft) =>
          draft.read({
            owner,
            key: descriptor,
            transient: true,
            build: () => factory(descriptor.factory),
          }).value,
      ) as T;
    },
    activate() {
      check(owner);
      if (owner.state === 'active') return;
      owner.state = 'active';
      try {
        duringPublication([owner], () => {
          for (const entry of owner.acquired) context(undefined, () => entry.scope.activate());
          attach(owner);
        });
      } catch (error) {
        settle([() => api.deactivate()], [error]);
      }
    },
    deactivate() {
      if (owner.state !== 'active') return;
      duringPublication([owner], () => {
        owner.state = 'inactive';
        settle(
          [...owner.acquired]
            .reverse()
            .map((entry) => () => context(undefined, () => entry.scope.deactivate())),
        );
      });
    },
    dispose() {
      if (owner.state === 'disposed') return;
      if (owner.publishing) throw new Error('Reentrant injector publication');
      owner.state = 'disposed';
      owner.parent?.children.delete(owner);
      const children = [...owner.children].reverse();
      const entries = [...owner.acquired].reverse();
      owner.children.clear();
      owner.acquired.clear();
      settle([
        ...children.map((child) => () => child.api.dispose()),
        ...entries.map((entry) => () => {
          entry.valid = false;
          entry.binding.value = undefined;
          context(undefined, () => entry.scope.dispose());
        }),
      ]);
    },
  };
  const owner: Owner = {
    api,
    parent,
    onError: options.onError ?? parent?.onError,
    bindings: new Map(),
    roots: new WeakMap(),
    children: new Set(),
    acquired: new Set(),
    state: 'inactive',
    publishing: false,
  };
  if ((import.meta as { env?: { JOINBUD_INSPECT?: boolean } }).env?.JOINBUD_INSPECT === true) {
    Object.defineProperty(api, Symbol.for('joinbud.inspect.v1'), {
      value: () => ({
        kind: 'injector',
        state: owner.state,
        hasParent: !!owner.parent,
        children: owner.children.size,
        bindings: [...owner.bindings.keys()].map((key) => key.name),
        providers: [...owner.acquired].map((entry) => ({
          name: entry.binding.key.name,
          dependencies: [...entry.deps].map((dep) => dep.binding.key.name),
        })),
      }),
    });
  }
  definitions(options, owner);
  owners.set(api, owner);
  return api;
}

/**
 * Create an independent, initially inactive application or request root.
 * @typeParam P - Inferred provider registrations for this root.
 * @param options - Registrations owned by the new root.
 * @returns A root injector with independent caches and lifecycles.
 */
export function createInjector<const P extends readonly Provider[] = readonly Provider[]>(
  options: InjectorOptions<P> = {},
): Injector {
  return makeInjector(options);
}

/**
 * Install a synchronous lookup owner for a callback, restoring the previous one on return.
 * @typeParam T - Callback result.
 * @param injector - Explicit owner from which to resolve dependencies.
 * @param fn - Work performed within this synchronous injection context.
 * @returns The callback result. Capture dependencies before any asynchronous continuation.
 */
export function runInInjectionContext<T>(injector: Injector | Resolution, fn: () => T): T {
  if (injector instanceof Draft) return injector.run(fn);
  if (!('beginResolution' in injector)) throw Error('Unknown resolution');
  const owner = owners.get(injector);
  if (!owner) throw new Error('Unknown injector');
  check(owner);
  return context({ owner, draft: current?.draft }, fn);
}

/**
 * Resolve a required dependency in the active synchronous injection context.
 * @typeParam T - Value associated with the token.
 * @param key - Identity to resolve.
 * @param options - Scope restrictions.
 * @returns The bound value.
 */
export function inject<T>(key: Token<T>, options?: LookupOptions & { optional?: false }): T;
/**
 * Resolve a dependency with a dynamic or optional missing-value policy.
 * @typeParam T - Value associated with the token.
 * @param key - Identity to resolve.
 * @param options - Scope and optional policy.
 * @returns The bound value or undefined on an optional miss.
 */
export function inject<T>(key: Token<T>, options: LookupOptions): T | undefined;
export function inject<T>(key: Token<T>, options: LookupOptions = {}): T | undefined {
  if (!current) throw new Error('inject requires a synchronous injection context');
  const { owner, draft } = current;
  return draft ? (draft.lookup(owner, key, options) as T) : owner.api.get(key, options);
}

/**
 * Register restartable external work while constructing a service.
 * @param start - Called on activation and may return its corresponding cleanup.
 * @returns An idempotent cancellation function.
 */
export function onActivate(start: Parameters<ReactiveScope['onActivate']>[0]): () => void {
  if (!current?.scope) throw new Error('onActivate requires a service factory');
  return current.scope.onActivate(start);
}

/**
 * Register final cleanup for an owned factory instance.
 * @param cleanup - Cleanup to execute on final release in reverse acquisition order.
 * @returns An idempotent cancellation function.
 */
export function onDispose(cleanup: () => void): () => void {
  if (!current?.scope) throw new Error('onDispose requires a service factory');
  return current.scope.onDispose(cleanup);
}
