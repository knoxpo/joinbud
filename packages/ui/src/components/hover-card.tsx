// More about what a text names, in a card that opens beside it. What is in the card is only
// rendered while it is open, so it can load what it shows.
import { PreviewCard } from '@base-ui/react/preview-card';
import type { ReactElement, ReactNode } from 'react';
import { cn } from '../lib/utils.ts';
import { Popover, PopoverContent, PopoverTrigger } from './popover.tsx';

const mark =
  'rounded-sm font-medium underline decoration-foreground/25 decoration-dotted underline-offset-4 outline-none hover:decoration-solid focus-visible:ring-2 focus-visible:ring-ring';
const delay = 300;
const size = 'w-80 gap-3 p-4';

/**
 * With a `link`, the pointer or the focus opens the card, and a click follows the link. Without one
 * a click opens it too, which also works on a phone.
 */
export function HoverCard({
  link,
  label,
  card,
  className,
  children,
}: {
  link?: ReactElement;
  /** What the card is about, for screen readers. */
  label: string;
  card: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  if (!link)
    return (
      <Popover>
        <PopoverTrigger openOnHover delay={delay} className={cn('cursor-pointer', mark, className)}>
          {children}
        </PopoverTrigger>
        <PopoverContent align="start" sideOffset={6} className={size} aria-label={label}>
          {card}
        </PopoverContent>
      </Popover>
    );
  return (
    <PreviewCard.Root>
      <PreviewCard.Trigger delay={delay} render={link} className={cn(mark, className)}>
        {children}
      </PreviewCard.Trigger>
      <PreviewCard.Portal>
        <PreviewCard.Positioner align="start" sideOffset={6} className="isolate z-50">
          <PreviewCard.Popup
            data-slot="hover-card"
            aria-label={label}
            className={cn(
              'flex max-w-(--available-width) origin-(--transform-origin) flex-col rounded-xl border bg-popover text-sm text-popover-foreground shadow-lg outline-hidden transition duration-100 data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0',
              size,
            )}
          >
            {card}
          </PreviewCard.Popup>
        </PreviewCard.Positioner>
      </PreviewCard.Portal>
    </PreviewCard.Root>
  );
}
