import { GripVerticalIcon } from 'lucide-react';
import {
  type ComponentProps,
  createContext,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useContext,
  useRef,
  useState,
} from 'react';
import { cn } from '../lib/utils.ts';
import { Button } from './button.tsx';

interface Box {
  readonly top: number;
  readonly height: number;
}
interface Drag {
  readonly from: number;
  readonly to: number;
  readonly offset: number;
  /** Where the entries were when the drag started, within the list. */
  readonly boxes: readonly Box[];
  /** Where the pointer was then, within the list. */
  readonly start: number;
}

/** The place of an entry that was dragged by `offset`: it passes those whose middle it covers. */
export function placeOf(boxes: readonly Box[], from: number, offset: number): number {
  const own = boxes[from];
  if (!own) return from;
  const top = own.top + offset;
  let to = from;
  boxes.forEach((box, i) => {
    const middle = box.top + box.height / 2;
    if (i < from && top < middle) to--;
    if (i > from && top + own.height > middle) to++;
  });
  return to;
}

/** How far the other entries make room. */
function shift({ boxes, from, to, offset }: Drag, index: number): number {
  if (index === from) return offset;
  const [first, second] = boxes;
  const own = boxes[from];
  if (!first || !second || !own) return 0;
  const step = own.height + second.top - first.top - first.height;
  if (index > from && index <= to) return -step;
  return index < from && index >= to ? step : 0;
}

const List = createContext<{
  readonly drag: Drag | undefined;
  readonly begin: (index: number, event: PointerEvent<HTMLElement>) => void;
  readonly follow: (event: PointerEvent<HTMLElement>) => void;
  readonly drop: () => void;
  readonly cancel: () => void;
  readonly step: (index: number, by: number, handle: HTMLElement) => void;
} | null>(null);
const Item = createContext(0);

/** An ordered list whose entries can be dragged, or moved with the arrow keys, by their handle. */
export function Sortable({
  onMove,
  className,
  children,
  ...props
}: ComponentProps<'ol'> & { onMove: (from: number, to: number) => void }) {
  const list = useRef<HTMLOListElement>(null);
  const [drag, setDrag] = useState<Drag>();
  const [said, setSaid] = useState('');
  const edge = () => list.current?.getBoundingClientRect().top ?? 0;
  const move = (from: number, to: number) => {
    onMove(from, to);
    setSaid(`Now at place ${to + 1} of ${list.current?.children.length}`);
  };
  return (
    <List.Provider
      value={{
        drag,
        begin(from, event) {
          if (event.button !== 0 || !list.current) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          const boxes = Array.from(list.current.children, (child) => {
            const { top, height } = child.getBoundingClientRect();
            return { top: top - edge(), height };
          });
          setDrag({ from, to: from, offset: 0, boxes, start: event.clientY - edge() });
        },
        follow(event) {
          if (!drag) return;
          const offset = event.clientY - edge() - drag.start;
          setDrag({ ...drag, offset, to: placeOf(drag.boxes, drag.from, offset) });
          event.currentTarget.scrollIntoView({ block: 'nearest' });
        },
        drop() {
          if (drag && drag.to !== drag.from) move(drag.from, drag.to);
          setDrag(undefined);
        },
        cancel: () => setDrag(undefined),
        step(index, by, handle) {
          const to = index + by;
          if (to < 0 || to >= (list.current?.children.length ?? 0)) return;
          move(index, to);
          // An element that moves in the document loses the focus.
          requestAnimationFrame(() => handle.focus());
        },
      }}
    >
      <ol ref={list} className={cn('flex flex-col gap-3 empty:hidden', className)} {...props}>
        {children}
      </ol>
      <span role="status" className="sr-only">
        {said}
      </span>
    </List.Provider>
  );
}

/** One entry. `index` is its place in the list. */
export function SortableItem({
  index,
  className,
  ...props
}: ComponentProps<'li'> & { index: number }) {
  const drag = useContext(List)?.drag;
  const by = drag ? shift(drag, index) : 0;
  return (
    <Item.Provider value={index}>
      <li
        className={cn(
          'group/item relative rounded-lg border bg-card',
          drag?.from === index && 'z-10 shadow-lg',
          drag && drag.from !== index && 'transition-transform motion-reduce:transition-none',
          className,
        )}
        style={by ? { transform: `translateY(${by}px)` } : undefined}
        {...props}
      />
    </Item.Provider>
  );
}

/** Six dots to grab an entry by. A mouse sees them over the entry, and a touch screen always. */
export function SortableHandle({ label }: { label: string }): ReactNode {
  const list = useContext(List);
  const index = useContext(Item);
  if (!list) return null;
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape' && list.drag) {
      event.stopPropagation();
      list.cancel();
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    if (!list.drag) list.step(index, event.key === 'ArrowUp' ? -1 : 1, event.currentTarget);
  };
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title="Drag, or press the arrow keys"
      className="shrink-0 cursor-grab touch-none text-muted-foreground opacity-0 select-none group-hover/item:opacity-100 focus-visible:opacity-100 active:cursor-grabbing pointer-coarse:opacity-100"
      onPointerDown={(event) => list.begin(index, event)}
      onPointerMove={list.follow}
      onPointerUp={list.drop}
      onLostPointerCapture={list.cancel}
      onKeyDown={onKeyDown}
    >
      <GripVerticalIcon />
    </Button>
  );
}
