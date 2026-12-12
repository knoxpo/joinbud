/** Live observer edges and accepted changes of one signal cell. */
export interface SignalInspection {
  /** Discriminant for narrowing inspection results. */
  kind: 'signal';
  /** Direct reverse edges currently attached to the cell. */
  observers: number;
  /** Monotonic accepted value or failure revision. */
  revision: number;
}
/** Restartable work and final release obligations for one reactive scope. */
export interface ScopeInspection {
  /** Discriminant for narrowing inspection results. */
  kind: 'scope';
  /** Current ownership state. */
  state: 'active' | 'inactive' | 'disposed';
  /** Restartable registrations, including effects and watches. */
  registrations: number;
  /** Number of registered start callbacks with a live cleanup. */
  cleanups: number;
  /** Number of final disposal callbacks still attached. */
  finalizers: number;
}
/** A materialized provider and its direct injection dependencies. */
export interface ProviderInspection {
  /** Display name of this provider. */
  name: string;
  /** Display names requested while constructing this provider. */
  dependencies: readonly string[];
}
/** Committed provider graph for the specified injector owner. */
export interface InjectorInspection {
  /** Discriminant for narrowing inspection results. */
  kind: 'injector';
  /** Current ownership state. */
  state: 'active' | 'inactive' | 'disposed';
  /** Whether resolution can continue through a parent injector. */
  hasParent: boolean;
  /** Child injectors attached to this owner. */
  children: number;
  /** Explicit registrations, without instantiating lazy providers. */
  bindings: readonly string[];
  /** Already committed instances and direct dependencies, without instance data. */
  providers: readonly ProviderInspection[];
}
/** Identity and validation state for a form node. */
export interface FormInspection {
  /** Discriminant for narrowing inspection results. */
  kind: 'form';
  /** Stable identity suitable for correlating rows and edits. */
  id: string;
  /** Aggregate validation status or disposed for a detached handle. */
  status: string;
  /** Whether the live node has recorded a user edit. */
  dirty: boolean;
}
/** Operation ownership and scheduling status for one resource. */
export interface ResourceInspection {
  /** Discriminant for narrowing inspection results. */
  kind: 'resource';
  /** Monotonic count of initiated operations, including superseded operations. */
  revision: number;
  /** Current resource loading or result state. */
  status: string;
  /** Whether parameter observation currently belongs to an active owner. */
  active: boolean;
  /** Whether the resource has reached final disposal. */
  disposed: boolean;
}
/** Development-only, value-redacted view of an explicitly selected framework object. */
export type RuntimeInspection =
  | SignalInspection
  | ScopeInspection
  | InjectorInspection
  | FormInspection
  | ResourceInspection;

/** Inspect a single framework object created with Vite development instrumentation enabled.
 * @param target - A selected signal, scope, injector, form node or resource.
 * @returns Fresh metadata, or undefined when the target has no development instrumentation.
 */
export function inspectRuntime(target: object): RuntimeInspection | undefined {
  const read = Object.getOwnPropertyDescriptor(target, Symbol.for('joinbud.inspect.v1'))?.value;
  return typeof read === 'function' ? read() : undefined;
}
