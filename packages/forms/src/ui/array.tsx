import { useSignalValue } from '@joinbud/react';
import {
  type ButtonHTMLAttributes,
  createContext,
  type ReactNode,
  type Ref,
  useContext,
  useLayoutEffect,
  useRef,
} from 'react';
import type { ArrayControls, FormNode, NodeFor, Shape, ValueOf } from '../index.js';
import { useArrayDrag } from './array-drag.js';

const userEdit = { source: 'user' } as const;

type Row = Pick<FormNode<unknown>, 'id' | 'isDisposed' | 'disabled' | 'readonly' | 'hidden'>;
type ArrayNode<S extends Shape<unknown>> = FormNode<ValueOf<S>[]> & ArrayControls<S>;

/** Props to spread into the application's actual button element. */
export interface ArrayButtonProps {
  /** An array action stays inside the current form. */
  type: 'button';
  /** Whether the action is currently available. */
  disabled: boolean;
  /** Focus fallback for the main add button. */
  ref?: Ref<HTMLButtonElement>;
  /** Perform the user action against the live array. */
  onClick(): void;
}

/** Props for the dedicated row handle. Arrow keys provide the same operation as dragging. */
export type ArrayDragHandleProps = Pick<
  ButtonHTMLAttributes<HTMLButtonElement>,
  | 'onKeyDown'
  | 'onPointerDown'
  | 'onPointerMove'
  | 'onPointerUp'
  | 'onPointerCancel'
  | 'onLostPointerCapture'
> & {
  /** A reorder handle stays inside the current form. */
  type: 'button';
  /** Whether the row can initiate a reorder. */
  disabled: boolean;
  /** Name identifying the row and its reorder action. */
  'aria-label': string;
  /** Keyboard shortcuts when the handle has focus. */
  'aria-keyshortcuts': 'ArrowUp ArrowDown';
  /** Marks the dedicated button for the packaged CSS. */
  'data-joinbud-drag-handle': '';
};

/** Current rows and optional positional actions.
 * @typeParam S - Shape of an array element. */
export interface FieldArrayView<S extends Shape<unknown>> {
  /** Ordered live rows. */
  rows: readonly NodeFor<S>[];
  /** Add a row at the end. */
  addButtonProps: ArrayButtonProps;
  /** Add a row at the start. */
  addFirstButtonProps: ArrayButtonProps;
  /** Insert a row at a position.
   * @param index - Zero-based insertion position. */
  addAtButtonProps(index: number): ArrayButtonProps;
  /** Remove a row at a position.
   * @param index - Zero-based existing position. */
  removeAtButtonProps(index: number): ArrayButtonProps;
  /** Remove the first row. */
  removeFirstButtonProps: ArrayButtonProps;
  /** Remove the last row. */
  removeLastButtonProps: ArrayButtonProps;
}

/** Bind a typed array node to application-owned row layout.
 * @typeParam S - Shape of an array element. */
export interface FieldArrayProps<S extends Shape<unknown>> {
  /** Existing array node. */
  node: ArrayNode<S>;
  /** Create the full value for a new row when an add action runs. */
  createItem(): ValueOf<S>;
  /** Render rows and buttons in the application layout.
   * @param view - Current rows and action props. */
  children(view: FieldArrayView<S>): ReactNode;
}

interface ArrayScope {
  index(row: Row): number;
  readonly length: number;
  canEdit(row: Row): boolean;
  remove(row: Row): void;
  reorder(row: Row, to: number): void;
  register(row: Row, root: HTMLFieldSetElement | null): void;
  drag: ReturnType<typeof useArrayDrag<Row>>;
}

const Scope = createContext<ArrayScope | null>(null);

function button(
  disabled: boolean,
  onClick: () => void,
  ref?: Ref<HTMLButtonElement>,
): ArrayButtonProps {
  return { type: 'button', disabled, onClick, ref };
}

function canEdit(node: Row): boolean {
  return (
    !node.isDisposed() && !node.disabled.peek() && !node.readonly.peek() && !node.hidden.peek()
  );
}

/** Renders an array using the app's own row layout and placement of action buttons.
 * @typeParam S - Shape of an array element.
 * @param props - Live array, initial-value factory, and render callback. */
export function FieldArray<S extends Shape<unknown>>(props: FieldArrayProps<S>) {
  const { node, createItem, children } = props;
  const rows = useSignalValue(node.controls);
  const disabled = useSignalValue(node.disabled);
  const readOnly = useSignalValue(node.readonly);
  const hidden = useSignalValue(node.hidden);
  const addRef = useRef<HTMLButtonElement>(null);
  const roots = useRef(new Map<Row, HTMLFieldSetElement>());
  const pending = useRef<{ targets: readonly Row[]; restoreActive?: HTMLElement } | null>(null);

  useLayoutEffect(() => {
    const next = pending.current;
    if (!next) return;
    pending.current = null;
    for (const row of next.targets) {
      const root = roots.current.get(row);
      if (!root) continue;
      const active = next.restoreActive;
      if (
        active &&
        root.contains(active) &&
        !active.matches(':disabled') &&
        !active.closest('[hidden]')
      ) {
        active.focus();
        return;
      }
      const available = (selector: string) =>
        Array.from(root.querySelectorAll<HTMLElement>(selector)).find(
          (target) => !target.matches(':disabled') && !target.closest('[hidden]'),
        );
      const focusable = available('[data-joinbud-field]') ?? available('button');
      if (focusable) {
        focusable.focus();
        return;
      }
    }
    if (!addRef.current?.disabled) addRef.current?.focus();
  });

  const locked = disabled || readOnly || hidden;
  const index = (row: Row) => {
    if (node.isDisposed()) return -1;
    const current: readonly Row[] = node.controls.peek();
    return current.indexOf(row);
  };
  const eligible = (row: Row) => canEdit(node) && canEdit(row) && index(row) >= 0;
  const add = (position: number | 'first' | 'last') => {
    if (!canEdit(node)) return;
    const length = node.controls.peek().length;
    if (
      typeof position === 'number' &&
      (!Number.isSafeInteger(position) || position < 0 || position > length)
    )
      return;
    const value = createItem();
    const newRow =
      position === 'first'
        ? node.addFirst(value, userEdit)
        : position === 'last'
          ? node.add(value, userEdit)
          : node.addAt(position, value, userEdit);
    pending.current = { targets: [newRow] };
  };
  const remove = (row: Row, position?: number | 'first' | 'last') => {
    if (!eligible(row)) return;
    const liveRows = node.controls.peek();
    const at = index(row);
    pending.current = { targets: [...liveRows.slice(at + 1), ...liveRows.slice(0, at).reverse()] };
    if (position === 'first') node.removeFirst(userEdit);
    else if (position === 'last') node.removeLast(userEdit);
    else if (position !== undefined) node.removeAt(at, userEdit);
    else node.remove(row.id, userEdit);
  };
  const removePosition = (position: number | 'first' | 'last') => {
    if (!canEdit(node)) return;
    const liveRows = node.controls.peek();
    const row =
      liveRows[position === 'first' ? 0 : position === 'last' ? liveRows.length - 1 : position];
    if (row) remove(row, position);
  };
  const reorder = (row: Row, to: number) => {
    if (!eligible(row) || !Number.isSafeInteger(to)) return;
    const from = index(row);
    if (from === to || to < 0 || to >= node.controls.peek().length) return;
    const active = roots.current.get(row)?.ownerDocument.activeElement;
    pending.current = {
      targets: [row],
      restoreActive: active instanceof HTMLElement ? active : undefined,
    };
    node.reorder(from, to, userEdit);
  };

  const drag = useArrayDrag<Row>(
    index,
    (element) =>
      node.isDisposed()
        ? undefined
        : node.controls.peek().find((row) => roots.current.get(row) === element),
    eligible,
    reorder,
  );

  const scope: ArrayScope = {
    index,
    length: rows.length,
    canEdit: eligible,
    remove,
    reorder,
    drag,
    register(row, root) {
      if (root) roots.current.set(row, root);
      else roots.current.delete(row);
    },
  };
  const lastRow = rows.at(-1);

  return (
    <Scope.Provider value={scope}>
      <div
        {...drag.container}
        data-joinbud-field-array=""
        hidden={hidden}
        className="joinbud-field-array"
      >
        {children({
          rows,
          addButtonProps: button(locked, () => add('last'), addRef),
          addFirstButtonProps: button(locked, () => add('first')),
          addAtButtonProps: (at) =>
            button(locked || !Number.isSafeInteger(at) || at < 0 || at > rows.length, () =>
              add(at),
            ),
          removeAtButtonProps: (at) =>
            button(locked || !rows[at] || !eligible(rows[at]), () => removePosition(at)),
          removeFirstButtonProps: button(locked || !rows[0] || !eligible(rows[0]), () =>
            removePosition('first'),
          ),
          removeLastButtonProps: button(locked || !lastRow || !eligible(lastRow), () =>
            removePosition('last'),
          ),
        })}
      </div>
    </Scope.Provider>
  );
}

/** Actions bound to a particular live array row. */
export interface FieldArrayItemView {
  /** Remove this row from its current array. */
  removeButtonProps: ArrayButtonProps;
  /** Props for an app-placed drag handle with keyboard reordering. */
  dragHandleProps: ArrayDragHandleProps;
  /** Move the row to an adjacent position.
   * @param direction - Direction relative to the current row. */
  moveButtonProps(direction: 'up' | 'down'): ArrayButtonProps;
  /** Move the row to an exact position if reordering is enabled.
   * @param index - Final zero-based position. */
  reorderTo(index: number): void;
}

/** One row in an enclosing FieldArray. */
export interface FieldArrayItemProps {
  /** Live row to manage. */
  node: Row;
  /** Visible and accessible row label. */
  label?: string;
  /** Additional class on the row container. */
  className?: string;
  /** Row-specific interaction settings. */
  config?: {
    /** Whether the row can initiate moves and drag reordering. */
    reorder?: boolean;
  };
  /** Render the fields and actions for this row.
   * @param view - Row-scoped actions. */
  children(view: FieldArrayItemView): ReactNode;
}

/** Groups one live row and scopes its remove and reorder triggers to that row.
 * @param props - Live row and field content. */
export function FieldArrayItem(props: FieldArrayItemProps) {
  const { node, label, className, config, children } = props;
  const scope = useContext(Scope);
  const disabled = useSignalValue(node.disabled);
  const readOnly = useSignalValue(node.readonly);
  const hidden = useSignalValue(node.hidden);
  const clearDrag = scope?.drag.clear;
  useLayoutEffect(() => () => clearDrag?.(node), [clearDrag, node]);
  useLayoutEffect(() => {
    if (disabled || readOnly || hidden || !config?.reorder) clearDrag?.(node);
  }, [clearDrag, config?.reorder, disabled, hidden, node, readOnly]);
  if (!scope || scope.index(node) < 0)
    throw new Error('FieldArrayItem must receive a live row from its enclosing FieldArray.');
  const locked = disabled || readOnly || hidden || !scope.canEdit(node);
  const dragLocked = locked || !config?.reorder || scope.length < 2;
  const drag = scope.drag.drag;
  const target = drag?.target;
  const reorderTo = (index: number) => {
    if (config?.reorder) scope.reorder(node, index);
  };
  return (
    <fieldset
      className={className ? `joinbud-array-item ${className}` : 'joinbud-array-item'}
      data-joinbud-array-item=""
      data-joinbud-dragging={drag?.source === node ? 'true' : undefined}
      data-joinbud-drop-position={target?.row === node ? target.position : undefined}
      hidden={hidden}
      ref={(root) => scope.register(node, root)}
    >
      {label && <legend className="joinbud-array-label">{label}</legend>}
      {children({
        removeButtonProps: button(locked, () => scope.remove(node)),
        dragHandleProps: {
          ...scope.drag.handle(node, !dragLocked),
          type: 'button',
          disabled: dragLocked,
          'aria-label': label ? `Reorder ${label}` : 'Reorder row',
          'aria-keyshortcuts': 'ArrowUp ArrowDown',
          'data-joinbud-drag-handle': '',
          onKeyDown(event) {
            if (event.key === 'Escape') scope.drag.clear(node);
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
            event.preventDefault();
            scope.drag.clear(node);
            reorderTo(scope.index(node) + (event.key === 'ArrowUp' ? -1 : 1));
          },
        },
        moveButtonProps(direction) {
          const delta = direction === 'up' ? -1 : 1;
          const target = scope.index(node) + delta;
          return button(locked || !config?.reorder || target < 0 || target >= scope.length, () =>
            reorderTo(scope.index(node) + delta),
          );
        },
        reorderTo,
      })}
    </fieldset>
  );
}
