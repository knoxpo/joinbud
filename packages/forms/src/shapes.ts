import type { StandardSchemaV1 } from '@standard-schema/spec';
import { type FieldUI, type FieldUIFor, freezeFieldUI } from './presentation.js';

declare const model: unique symbol;
declare const optionData: unique symbol;

/** Defines the editable type and runtime construction rule for a node.
 * @typeParam T - The complete editable value.
 * @typeParam TData - App data attached to field choices. */
export interface Shape<T, TData = unknown> {
  /** Runtime rule selected by the shape constructor. */
  readonly kind: 'field' | 'group' | 'array' | 'tuple' | 'record' | 'nullable' | 'variant';
  /** Reject portable snapshots for this field, including passwords and other editor-only secrets. */
  readonly sensitive?: boolean;
  /** Portable presentation metadata declared for an atomic field. */
  readonly ui?: FieldUI<TData>;
  /** Phantom type witness, absent from serialized form data. */
  readonly [model]?: T;
  /** Phantom choice data witness for framework bindings. */
  readonly [optionData]?: TData;
}

/** Extracts the editable value from a descriptor.
 * @typeParam S - Form structure descriptor. */
export type ValueOf<S> = S extends Shape<infer T> ? T : never;

/** Extracts app-owned choice metadata from a descriptor.
 * @typeParam S - Form structure descriptor. */
export type OptionDataOf<S> = S extends Shape<unknown, infer TData> ? TData : never;

type Shapes = Record<string, Shape<unknown>>;
type Members<C> = { -readonly [K in keyof C]: ValueOf<C[K]> };
interface Group<C extends Shapes> extends Shape<Members<C>> {
  readonly kind: 'group';
  readonly members: C;
}
interface Items<S extends Shape<unknown>> extends Shape<ValueOf<S>[]> {
  readonly kind: 'array';
  readonly item: S;
}
interface Named<S extends Shape<unknown>> extends Shape<Record<string, ValueOf<S>>> {
  readonly kind: 'record';
  readonly item: S;
}
interface Fixed<C extends readonly Shape<unknown>[]> extends Shape<Members<C>> {
  readonly kind: 'tuple';
  readonly items: C;
}
interface Nullable<S extends Shape<unknown>> extends Shape<ValueOf<S> | null> {
  readonly kind: 'nullable';
  readonly item: S;
}
interface Variant<C extends Shapes> extends Shape<ValueOf<C[keyof C]>> {
  readonly kind: 'variant';
  readonly discriminant: string;
  readonly members: C;
}

/** Treat one typed value as an atomic control, including object or array values.
 * @typeParam T - Editable atomic type.
 * @typeParam TData - App data attached to field choices.
 * @param options - Enable the sensitive-data snapshot restriction or describe the field's presentation.
 * @returns An immutable field descriptor. */
export function field<T, TData = unknown>(
  options: { sensitive?: boolean; ui?: FieldUIFor<T, TData> } = {},
): Shape<T, TData> {
  const shape = { kind: 'field' as const, sensitive: options.sensitive ?? false };
  return options.ui
    ? Object.freeze({ ...shape, ui: freezeFieldUI(options.ui) })
    : Object.freeze(shape);
}

/** Describe named, independently addressable child controls.
 * @typeParam C - Map from model keys to child descriptors.
 * @param members - Descriptors for every required model key.
 * @returns A group descriptor retaining each child type. */
export function group<const C extends Shapes>(members: C): Group<C> {
  return Object.freeze({ kind: 'group', members: Object.freeze({ ...members }) });
}
/** Describe a dynamic ordered sequence, including an initially empty array.
 * @typeParam S - Shape used for every inserted element.
 * @param item - Recursive element descriptor.
 * @returns A descriptor for an ordered collection. */
export function array<S extends Shape<unknown>>(item: S): Items<S> {
  return Object.freeze({ kind: 'array', item });
}
/** Describe a dynamic dictionary of independently owned controls.
 * @typeParam S - Shape for each record value.
 * @param item - Recursive value descriptor.
 * @returns A dynamic named collection. */
export function record<S extends Shape<unknown>>(item: S): Named<S> {
  return Object.freeze({ kind: 'record', item });
}
/** Describe fixed, heterogeneous positions.
 * @typeParam C - Positional child descriptors.
 * @param items - Descriptors in required tuple order.
 * @returns A fixed-size tuple descriptor. */
export function tuple<const C extends readonly Shape<unknown>[]>(items: C): Fixed<C> {
  return Object.freeze({ kind: 'tuple', items: Object.freeze([...items]) as unknown as C });
}
/** Allow null or a subtree with an explicit runtime shape.
 * @typeParam S - Shape used for a present value.
 * @param item - Non-null branch descriptor.
 * @returns A nullable subtree descriptor. */
export function nullable<S extends Shape<unknown>>(item: S): Nullable<S> {
  return Object.freeze({ kind: 'nullable', item });
}
/** Select a shape using an explicit string discriminator on the input object.
 * @typeParam C - Branch descriptors keyed by discriminator value.
 * @param discriminant - Field selecting the active branch.
 * @param members - Available branch descriptors.
 * @returns An explicitly discriminated structure. */
export function variant<const C extends Shapes>(discriminant: string, members: C): Variant<C> {
  return Object.freeze({ kind: 'variant', discriminant, members: Object.freeze({ ...members }) });
}
/** Reuse a descriptor; each placement constructs new identities, metadata and state.
 * @typeParam S - Descriptor to reuse.
 * @param definition - Shape returned by an existing form definition.
 * @returns The reusable immutable descriptor. */
export function subform<S extends Shape<unknown>>(definition: S): S {
  return definition;
}

export type RuntimeShape = Shape<unknown> &
  Partial<{
    item: Shape<unknown>;
    items: readonly Shape<unknown>[];
    members: Shapes;
    discriminant: string;
  }>;

export const ruleInputs = new WeakMap<Shape<unknown>, readonly (() => unknown)[]>();
export const rules = new WeakMap<Shape<unknown>, readonly StandardSchemaV1[]>();
/** Add an independent Standard Schema validation rule to a field, group or collection.
 * @typeParam S - Descriptor that determines the local input type.
 * @param shape - Structure to validate, reused without altering other placements.
 * @param schema - Rule applied to this node's editable value.
 * @param dependencies - Optional synchronous signal read whose changes invalidate this rule.
 * @returns A descriptor carrying the additional local rule. */
export function validateWith<S extends Shape<unknown>>(
  shape: S,
  schema: StandardSchemaV1<ValueOf<S>, unknown>,
  dependencies?: () => unknown,
): S {
  const decorated = Object.freeze({ ...shape });
  ruleInputs.set(decorated, [
    ...(ruleInputs.get(shape) ?? []),
    ...(dependencies ? [dependencies] : []),
  ]);
  rules.set(decorated, [...(rules.get(shape) ?? []), schema]);
  return decorated;
}
