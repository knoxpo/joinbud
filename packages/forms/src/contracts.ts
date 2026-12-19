import type { ReadonlySignal } from '@joinbud/signals';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { FieldUI } from './presentation.js';
import type { OptionDataOf, Shape, ValueOf } from './shapes.js';

/** Node status in descending precedence for enabled subtrees. */
export type FormStatus = 'disabled' | 'pending' | 'invalid' | 'unvalidated' | 'valid';
/** Provenance of one edit. */
export interface EditOptions {
  /** User writes set sticky dirty state; program writes only affect modified state by default. */
  source?: 'user' | 'program';
}
/** Failure with the revision and identity to which it belongs. */
export interface FormIssue {
  /** Human-readable message from the validator. */
  message: string;
  /** Stable issue category, including fallback categories for schemas without codes. */
  code: string;
  /** Producer of this issue. */
  source: 'schema' | 'system' | 'server' | 'validator';
  /** ID of the resolved control, or the root when a path fails to resolve. */
  nodeId: string;
  /** Path in the captured validation snapshot. */
  path: readonly PropertyKey[];
  /** Model revision the issue describes. */
  revision: number;
}

/** An editor's transient input issue. It does not change the committed field value. */
export interface FieldDraft {
  /** Set or clear the blocking input message while this editor is attached.
   * @param message - Pass no message to clear the current issue. */
  setIssue(message?: string): void;
  /** Detach the editor and clear its input issue. */
  dispose(): void;
}
/** Validation and submission outcomes.
 * @typeParam O - Validated output passed to a successful submit callback. */
export type ValidationResult<O> =
  | { readonly status: 'valid'; readonly value: O }
  | { readonly status: 'invalid' | 'failed'; readonly issues: readonly FormIssue[] }
  | { readonly status: 'cancelled' | 'superseded' | 'busy' };
/** Server-side issue for the values sent by an application.
 * Unknown or absent paths attach to the root until a successful save or explicit replacement. */
export interface ServerIssue {
  /** Server-provided, displayable message. */
  message: string;
  /** Optional server-provided category. */
  code?: string;
  /** Application model path associated with the failure. */
  path?: readonly (string | number)[];
}
type ServerErrorPolicy = 'relevant-edit' | 'successful-submit';

/** Per-attempt cancellation and timeout controls. */
export interface ValidationOptions {
  /** Cancels the caller's wait even if the underlying schema ignores cancellation. */
  abortSignal?: AbortSignal;
  /** Positive duration after which validation fails with a blocking system issue. */
  timeoutMs?: number;
}
/** Controls state shared by every live form node.
 * @typeParam T - Editable value represented by this node.
 * @typeParam TData - App data attached to field choices. */
export interface FormNode<T, TData = unknown> {
  /** Stable logical identity; safe to use as a React key. */
  readonly id: string;
  /** Optional presentation metadata from this field's descriptor. */
  readonly ui?: FieldUI<TData>;
  /** Whether this exact generation has been detached. */
  isDisposed(): boolean;
  /** Complete immutable value snapshot, including disabled descendants. */
  value: ReadonlySignal<T>;
  /** Accepted value against which modified state is compared. */
  initialValue: ReadonlySignal<T>;
  /** User-origin edit since acceptance or reset, including descendants. */
  dirty: ReadonlySignal<boolean>;
  /** Value or topology differs from the accepted baseline. */
  modified: ReadonlySignal<boolean>;
  /** Blur or explicit touch on this node or a descendant. */
  touched: ReadonlySignal<boolean>;
  /** Effective interaction policy inherited from ancestors. */
  disabled: ReadonlySignal<boolean>;
  /** Blocks editing through UI bindings. */
  readonly: ReadonlySignal<boolean>;
  /** Visibility metadata; values and validation remain present. */
  hidden: ReadonlySignal<boolean>;
  /** Aggregate validation and participation state. */
  status: ReadonlySignal<FormStatus>;
  /** True only when the current aggregate status is valid. */
  valid: ReadonlySignal<boolean>;
  /** True only when invalid and no validation has higher precedence. */
  invalid: ReadonlySignal<boolean>;
  /** True while an applicable validation job is pending. */
  pending: ReadonlySignal<boolean>;
  /** Issues attached to this node itself. */
  errors: ReadonlySignal<readonly FormIssue[]>;
  /** Replace the complete value and check the descriptor's shape.
   * @param value - Complete editable value.
   * @param options - Origin of the edit. */
  setValue(value: T, options?: EditOptions): void;
  /** Record or clear local touch metadata.
   * @param touched - Local touch state; defaults to true. */
  markTouched(touched?: boolean): void;
  /** Record or clear local dirty metadata.
   * @param dirty - Local user-edit state; defaults to true. */
  markDirty(dirty?: boolean): void;
  /** Set local interaction participation.
   * @param disabled - Whether this node and its descendants are disabled. */
  setDisabled(disabled: boolean): void;
  /** Set the local read-only policy.
   * @param readonly - Whether bindings should block user edits. */
  setReadonly(readonly: boolean): void;
  /** Set local visibility.
   * @param hidden - Whether this subtree should be hidden by the UI. */
  setHidden(hidden: boolean): void;
  /** Restore accepted identities and values, clearing all interaction metadata. */
  reset(): void;
  /** Accept the current identities and values; preserve touched and clear dirty. */
  commitBaseline(): void;
}

/** Ordered collection operations that preserve identity for explicit moves.
 * @typeParam S - Recursive descriptor of one item. */
export interface ArrayControls<S extends Shape<unknown>> {
  /** Ordered live handles; positional reads track only structural updates. */
  controls: ReadonlySignal<readonly NodeFor<S>[]>;
  /** Get a live element by position.
   * @param index - Existing position. */
  at(index: number): NodeFor<S>;
  /** Add a fresh subtree at the end.
   * @param value - Complete element value.
   * @param options - Mutation origin. */
  add(value: ValueOf<S>, options?: EditOptions): NodeFor<S>;
  /** Add a fresh subtree at the beginning.
   * @param value - Complete element value.
   * @param options - Mutation origin. */
  addFirst(value: ValueOf<S>, options?: EditOptions): NodeFor<S>;
  /** Add a fresh subtree at an insertion boundary, from zero through the array length.
   * @param index - Insertion position.
   * @param value - Complete element value.
   * @param options - Mutation origin. */
  addAt(index: number, value: ValueOf<S>, options?: EditOptions): NodeFor<S>;
  /** Append a fresh subtree.
   * @param value - Complete element value.
   * @param options - Mutation origin. */
  append(value: ValueOf<S>, options?: EditOptions): NodeFor<S>;
  /** Prepend a fresh subtree.
   * @param value - Complete element value.
   * @param options - Mutation origin. */
  prepend(value: ValueOf<S>, options?: EditOptions): NodeFor<S>;
  /** Insert a fresh subtree at a boundary.
   * @param index - Insertion position.
   * @param value - Complete element value.
   * @param options - Mutation origin. */
  insert(index: number, value: ValueOf<S>, options?: EditOptions): NodeFor<S>;
  /** Release the subtree at a position.
   * @param index - Existing position.
   * @param options - Mutation origin. */
  removeAt(index: number, options?: EditOptions): void;
  /** Release the first subtree when the array contains an item.
   * @param options - Mutation origin. */
  removeFirst(options?: EditOptions): void;
  /** Release the last subtree when the array contains an item.
   * @param options - Mutation origin. */
  removeLast(options?: EditOptions): void;
  /** Release a subtree by identity.
   * @param id - Existing child ID.
   * @param options - Mutation origin. */
  remove(id: string, options?: EditOptions): void;
  /** Move an existing subtree with its metadata.
   * @param from - Current position.
   * @param to - Final position.
   * @param options - Mutation origin. */
  move(from: number, to: number, options?: EditOptions): void;
  /** Move an existing subtree to its final position, retaining its identity.
   * @param from - Current position.
   * @param to - Final position.
   * @param options - Mutation origin. */
  reorder(from: number, to: number, options?: EditOptions): void;
  /** Exchange two existing subtrees.
   * @param a - First position.
   * @param b - Second position.
   * @param options - Mutation origin. */
  swap(a: number, b: number, options?: EditOptions): void;
  /** Replace a subtree with a fresh generation.
   * @param index - Position to replace.
   * @param value - New complete item value.
   * @param options - Mutation origin. */
  replaceAt(index: number, value: ValueOf<S>, options?: EditOptions): NodeFor<S>;
  /** Replace every item with a fresh subtree.
   * @param values - Replacement values.
   * @param options - Mutation origin. */
  replaceAll(values: ValueOf<S>[], options?: EditOptions): void;
  /** Remove all subtrees.
   * @param options - Mutation origin. */
  clear(options?: EditOptions): void;
  /** Reuse matching subtrees by a unique non-empty business key.
   * @param values - Complete next sequence.
   * @param options - Explicit key selector and mutation origin. */
  reconcile(
    values: ValueOf<S>[],
    options: EditOptions & { key: (value: ValueOf<S>) => string | number },
  ): void;
}

type Patch<S extends Shape<unknown>> = S extends { kind: 'group'; members: infer C }
  ? {
      [K in keyof C]?: C[K] extends Shape<unknown> ? Patch<C[K]> : never;
    }
  : ValueOf<S>;
type Fields<C> = { readonly [K in keyof C]: C[K] extends Shape<unknown> ? NodeFor<C[K]> : never };
/** Node capabilities determined by the explicit descriptor, including atomic arrays.
 * @typeParam S - Descriptor used to construct the node. */
export type NodeFor<S extends Shape<unknown>> = FormNode<ValueOf<S>, OptionDataOf<S>> &
  (S extends { kind: 'group'; members: infer C }
    ? {
        /** Independently addressable child handles, including reserved model keys. */
        readonly fields: Fields<C>;
        /** Update the supplied fields, replacing array values.
         * @param value - Subset of named values.
         * @param options - Mutation origin. */
        patchValue(value: Patch<S>, options?: EditOptions): void;
      }
    : S extends { kind: 'array'; item: infer I extends Shape<unknown> }
      ? ArrayControls<I>
      : S extends { kind: 'record'; item: infer I extends Shape<unknown> }
        ? {
            /** The current named child handles. */
            controls: ReadonlySignal<Readonly<Record<string, NodeFor<I>>>>;
            /** Add or replace a named subtree.
             * @param key - Model property.
             * @param value - Complete item value.
             * @param options - Mutation origin. */
            put(key: string, value: ValueOf<I>, options?: EditOptions): NodeFor<I>;
            /** Remove an existing named subtree.
             * @param key - Model property.
             * @param options - Mutation origin. */
            remove(key: string, options?: EditOptions): void;
          }
        : S extends { kind: 'tuple'; items: infer C }
          ? { /** Stable positional controls. */ controls: ReadonlySignal<Fields<C>> }
          : S extends { kind: 'nullable'; item: infer I extends Shape<unknown> }
            ? { /** Current non-null child. */ branch: ReadonlySignal<NodeFor<I> | null> }
            : S extends { kind: 'variant'; members: infer C }
              ? { /** Current discriminated branch. */ branch: ReadonlySignal<Fields<C>[keyof C]> }
              : unknown);

/** Portable form data containing validated node identities, baselines and interaction metadata. */
export interface FormSnapshot {
  /** Schema of the serialized form payload. */
  readonly version: 1;
  /** Editable values and current control topology. */
  readonly current: unknown;
  /** Accepted values and topology retained for reset. */
  readonly baseline: unknown;
}

/** Configuration for a form with an explicit editable shape and optional validation transform.
 * @typeParam S - Editable descriptor.
 * @typeParam O - Validated output type. */
export interface FormOptions<S extends Shape<unknown>, O> {
  /** Runtime structure; required for empty collections and explicit atomic fields. */
  structure: S;
  /** Optional SSR or saved snapshot whose logical IDs must survive construction. */
  snapshot?: FormSnapshot;
  /** Produce fresh editable data for this form owner. */
  initialValue: () => ValueOf<S>;
  /** Validate and optionally transform editable data using Standard Schema V1. */
  schema?: StandardSchemaV1<ValueOf<S>, O>;
  /** Trigger automatic validation on active changes, on blur or only on submission. */
  mode?: 'change' | 'blur' | 'submit';
  /** Delay automatic validation by this many milliseconds. */
  debounceMs?: number;
  /** Maximum depth, starting at zero for the root. */
  maxDepth?: number;
  /** Maximum number of live controls in one form. */
  maxNodes?: number;
}
/** Root lifecycle and revision-bound submission.
 * @typeParam O - Validated output type.
 * @typeParam I - Editable input accepted by the root schema. */
export interface FormActions<O, I = unknown> {
  /** Replace the root validation rule and supersede work using the previous rule.
   * @param schema - Compatible input-to-output validation schema. */
  setSchema(schema: StandardSchemaV1<I, O>): void;
  /** True while a submit attempt validates or waits for its save callback. */
  submitting: ReadonlySignal<boolean>;
  /** Serialize plain form data, accepted topology and permitted interaction flags. */
  snapshot(): FormSnapshot;
  /** Restore a checked snapshot of this form generation's logical root.
   * @param snapshot - Previously captured values, identities and metadata. */
  restore(snapshot: FormSnapshot): void;
  /** Replace server-sourced errors while retaining current local validation results.
   * @param issues - Server issues belonging to the current editable data.
   * @param policy - Field-level clearing policy, defaulting to relevant edits. */
  setServerErrors(issues: readonly ServerIssue[], policy?: ServerErrorPolicy): void;
  /** Enable automatic validation for the current owner. */
  activate(): void;
  /** Stop automatic validation and cancel outstanding validation. */
  deactivate(): void;
  /** Release the entire tree and cancel outstanding work. */
  dispose(): void;
  /** Validate the current revision.
   * @param options - Cancellation and timeout policy. */
  validate(options?: ValidationOptions): Promise<ValidationResult<O>>;
  /** Validate and dispatch one immutable revision; accept only if it remains current.
   * @param save - Explicit save callback receiving transformed output.
   * @param options - Validation cancellation and timeout policy. */
  submit(save: (value: O) => unknown, options?: ValidationOptions): Promise<ValidationResult<O>>;
}
