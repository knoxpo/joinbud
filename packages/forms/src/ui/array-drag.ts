import { type PointerEvent, useCallback, useLayoutEffect, useRef, useState } from 'react';

const arraySelector = '[data-joinbud-field-array]';
const itemSelector = '[data-joinbud-array-item]';

type DropPosition = 'before' | 'after';

interface DropTarget<Row> {
  row: Row;
  position: DropPosition;
  index: number;
}

interface Drag<Row> {
  source: Row;
  target?: DropTarget<Row>;
}

interface Pointer<Row> {
  row: Row;
  id: number;
  x: number;
  y: number;
}

export function useArrayDrag<Row>(
  indexOf: (row: Row) => number,
  rowFor: (element: Element) => Row | undefined,
  canDrag: (row: Row) => boolean,
  reorder: (row: Row, index: number) => void,
) {
  const root = useRef<HTMLDivElement>(null);
  const live = useRef<Drag<Row> | undefined>(undefined);
  const pointer = useRef<Pointer<Row> | undefined>(undefined);
  const [drag, setDrag] = useState<Drag<Row>>();

  const update = useCallback((next: Drag<Row> | undefined) => {
    const current = live.current;
    if (
      current?.source === next?.source &&
      current?.target?.row === next?.target?.row &&
      current?.target?.position === next?.target?.position &&
      current?.target?.index === next?.target?.index
    )
      return;
    live.current = next;
    setDrag(next);
  }, []);

  const clear = useCallback(
    (row: Row) => {
      if (pointer.current?.row === row) pointer.current = undefined;
      if (live.current?.source === row) update(undefined);
      else if (live.current?.target?.row === row) update({ source: live.current.source });
    },
    [update],
  );

  useLayoutEffect(() => {
    const source = live.current?.source;
    if (source && !canDrag(source)) clear(source);
  });

  function targetAt(element: EventTarget | null, y: number): DropTarget<Row> | undefined {
    const source = live.current?.source;
    if (!source || !canDrag(source) || !(element instanceof Element)) return;
    if (element.closest(arraySelector) !== root.current) return;
    const rowElement = element.closest(itemSelector);
    if (!rowElement || rowElement.closest('[hidden]')) return;
    const row = rowFor(rowElement);
    if (!row || row === source) return;
    const from = indexOf(source);
    const destination = indexOf(row);
    if (from < 0 || destination < 0) return;
    const rect = rowElement.getBoundingClientRect();
    const position = y < rect.top + rect.height / 2 ? 'before' : 'after';
    const index = destination + Number(position === 'after') - Number(from < destination);
    if (index !== from) return { row, position, index };
  }

  function hover(element: EventTarget | null, y: number) {
    const current = live.current;
    if (current) update({ source: current.source, target: targetAt(element, y) });
  }

  function drop(element: EventTarget | null, y: number) {
    const current = live.current;
    if (!current) return;
    const target = targetAt(element, y);
    clear(current.source);
    if (target) reorder(current.source, target.index);
  }

  function matchingPointer(event: PointerEvent<HTMLButtonElement>, row: Row) {
    const current = pointer.current;
    return current?.id === event.pointerId && current.row === row ? current : undefined;
  }

  return {
    drag,
    clear,
    container: { ref: root },
    handle(row: Row, on: boolean) {
      return {
        onPointerDown(event: PointerEvent<HTMLButtonElement>) {
          if (pointer.current || !event.isPrimary || event.button !== 0 || !on || !canDrag(row))
            return;
          event.currentTarget.setPointerCapture(event.pointerId);
          pointer.current = { row, id: event.pointerId, x: event.clientX, y: event.clientY };
        },
        onPointerMove(event: PointerEvent<HTMLButtonElement>) {
          const start = matchingPointer(event, row);
          if (!start || !canDrag(row)) return;
          if (!live.current) {
            if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < 6) return;
            event.currentTarget.focus();
            update({ source: row });
          }
          hover(
            event.currentTarget.ownerDocument.elementFromPoint(event.clientX, event.clientY),
            event.clientY,
          );
        },
        onPointerUp(event: PointerEvent<HTMLButtonElement>) {
          if (!matchingPointer(event, row)) return;
          pointer.current = undefined;
          if (live.current?.source === row)
            drop(
              event.currentTarget.ownerDocument.elementFromPoint(event.clientX, event.clientY),
              event.clientY,
            );
        },
        onLostPointerCapture(event: PointerEvent<HTMLButtonElement>) {
          if (matchingPointer(event, row)) clear(row);
        },
        onPointerCancel(event: PointerEvent<HTMLButtonElement>) {
          if (matchingPointer(event, row)) clear(row);
        },
      };
    },
  };
}
