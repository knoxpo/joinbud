import { Dialog } from '@base-ui/react/dialog';
import { mergeProps } from '@base-ui/react/merge-props';
import { useRender } from '@base-ui/react/use-render';
import { ChevronLeftIcon, EqualIcon, PanelLeftIcon, XIcon } from 'lucide-react';
import {
  type ComponentProps,
  createContext,
  type ReactElement,
  type ReactNode,
  useContext,
  useState,
} from 'react';
import { useIsNarrow } from '../hooks/use-narrow.ts';
import { cn } from '../lib/utils.ts';
import { Button } from './button.tsx';
import { SheetOverlay } from './sheet.tsx';

const Context = createContext<{ open: boolean; setOpen: (open: boolean) => void }>({
  open: false,
  setOpen: () => undefined,
});

/** Lays out a {@link Sidebar} next to the page. */
function SidebarProvider({ className, ...props }: ComponentProps<'div'>) {
  const [open, setOpen] = useState(false);
  return (
    <Context value={{ open, setOpen }}>
      <div
        data-slot="sidebar-wrapper"
        className={cn('flex min-h-svh w-full', className)}
        {...props}
      />
    </Context>
  );
}

const dock =
  'flex h-11 w-fit shrink-0 items-center rounded-xl border bg-popover px-1 text-sm text-popover-foreground shadow-lg sm:hidden';

/** Beside the page in a wide window. {@link SidebarTrigger} opens it over the left of the page in
 * the window of a tablet, and from the bottom on a phone. Following a link closes it. */
function Sidebar({
  title,
  above,
  find,
  children,
}: {
  title: string;
  /** What a phone shows above the links, such as switchers. */
  above?: ReactNode;
  /** What the bar of a phone shows next to the button of the menu. */
  find?: ReactNode;
  children: ReactNode;
}) {
  const { open, setOpen } = useContext(Context);
  if (!useIsNarrow())
    return (
      <div
        data-slot="sidebar"
        className="sticky top-0 flex h-svh w-64 shrink-0 flex-col border-r bg-sidebar text-sm max-lg:hidden"
      >
        {children}
      </div>
    );
  return (
    <>
      <div
        data-slot="sidebar-dock"
        className={cn(
          dock,
          'fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 mx-auto',
        )}
      >
        {find}
        <SidebarTrigger />
      </div>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <SheetOverlay />
          <Dialog.Popup
            data-slot="sidebar"
            className="fixed z-50 flex flex-col text-sm outline-none transition duration-200 ease-in-out data-ending-style:opacity-0 data-starting-style:opacity-0 max-sm:inset-x-2 max-sm:bottom-[max(1rem,env(safe-area-inset-bottom))] max-sm:max-h-[calc(100svh-4rem)] max-sm:gap-2 max-sm:data-ending-style:translate-y-10 max-sm:data-starting-style:translate-y-10 sm:inset-y-0 sm:left-0 sm:w-64 sm:border-r sm:bg-sidebar sm:data-ending-style:-translate-x-10 sm:data-starting-style:-translate-x-10"
            onClick={(event) => {
              const link = (event.target as Element).closest('a');
              // Back changes the links that are shown here, so the sidebar stays.
              if (link && !link.closest('[data-slot=sidebar-back]')) setOpen(false);
            }}
          >
            <Dialog.Title className="sr-only">{title}</Dialog.Title>
            {above && <div className="flex flex-wrap gap-2 sm:hidden">{above}</div>}
            <div className="flex min-h-0 flex-1 flex-col max-sm:rounded-xl max-sm:border max-sm:bg-popover">
              {children}
            </div>
            <div className={cn(dock, 'mx-auto')}>
              {find}
              <Dialog.Close
                aria-label="Close menu"
                render={<Button variant="ghost" size="icon" className="size-9" />}
              >
                <XIcon />
              </Dialog.Close>
            </div>
            <Dialog.Close className="sr-only max-sm:hidden">Close menu</Dialog.Close>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

/** Opens the sidebar of a narrow window. The bar of a phone has one already. */
function SidebarTrigger({ className, ...props }: ComponentProps<typeof Button>) {
  const { open, setOpen } = useContext(Context);
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label="Menu"
      aria-expanded={open}
      className={cn('size-9 lg:hidden', className)}
      onClick={() => setOpen(true)}
      {...props}
    >
      <PanelLeftIcon className="max-sm:hidden" />
      <EqualIcon className="sm:hidden" />
    </Button>
  );
}

function SidebarHeader({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-header"
      className={cn('flex h-14 shrink-0 items-center px-4 max-sm:hidden', className)}
      {...props}
    />
  );
}

function SidebarContent({ className, ...props }: ComponentProps<'nav'>) {
  return (
    <nav
      data-slot="sidebar-content"
      className={cn('flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-2', className)}
      {...props}
    />
  );
}

function SidebarFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-footer"
      className={cn('flex shrink-0 flex-col gap-1 border-t p-2', className)}
      {...props}
    />
  );
}

/** Links under a small heading. */
function SidebarGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div data-slot="sidebar-group" className="flex flex-col pt-3">
      <p className="flex h-7 items-center px-3 text-xs font-medium text-muted-foreground">
        {label}
      </p>
      <SidebarMenu>{children}</SidebarMenu>
    </div>
  );
}

/** Names the part of the application that the sidebar shows, next to a link that leads out of it. */
function SidebarBack({ link, children }: { link: ReactElement; children: ReactNode }) {
  return (
    <div
      data-slot="sidebar-back"
      className="grid h-9 shrink-0 grid-cols-[2.25rem_1fr_2.25rem] items-center"
    >
      {useRender({
        render: link as useRender.RenderProp,
        props: {
          className:
            'flex size-9 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
          children: <ChevronLeftIcon className="size-4" />,
        },
      })}
      <p className="truncate text-center text-sm font-semibold">{children}</p>
    </div>
  );
}

function SidebarMenu({ className, ...props }: ComponentProps<'ul'>) {
  return (
    <ul data-slot="sidebar-menu" className={cn('flex flex-col gap-0.5', className)} {...props} />
  );
}

/** One link or button. The one with `aria-current` stands out. */
function SidebarMenuButton({ className, render, ...props }: useRender.ComponentProps<'button'>) {
  return (
    <li data-slot="sidebar-menu-item">
      {useRender({
        defaultTagName: 'button',
        props: mergeProps<'button'>(
          {
            className: cn(
              'flex min-h-9 w-full items-center gap-3 rounded-md px-3 py-1.5 text-left text-sm text-foreground/85 outline-none hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current]:bg-foreground/10 aria-[current]:font-medium aria-[current]:text-foreground [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:stroke-[1.75] [&>svg]:text-muted-foreground aria-[current]:[&>svg]:text-foreground',
              className,
            ),
          },
          props,
        ),
        render,
        state: { slot: 'sidebar-menu-button' },
      })}
    </li>
  );
}

export {
  Sidebar,
  SidebarBack,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarProvider,
  SidebarTrigger,
};
