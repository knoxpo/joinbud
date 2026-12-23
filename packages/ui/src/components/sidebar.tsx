import { mergeProps } from '@base-ui/react/merge-props';
import { useRender } from '@base-ui/react/use-render';
import { MenuIcon } from 'lucide-react';
import { type ComponentProps, createContext, type ReactNode, useContext, useState } from 'react';
import { useIsMobile } from '../hooks/use-mobile.ts';
import { cn } from '../lib/utils.ts';
import { Button } from './button.tsx';
import { Sheet, SheetContent, SheetTitle } from './sheet.tsx';

const Context = createContext<{ open: boolean; setOpen: (open: boolean) => void }>({
  open: false,
  setOpen: () => undefined,
});

/** Lays out a {@link Sidebar} next to the page, or above it when the window is narrow. */
function SidebarProvider({ className, ...props }: ComponentProps<'div'>) {
  const [open, setOpen] = useState(false);
  return (
    <Context value={{ open, setOpen }}>
      <div
        data-slot="sidebar-wrapper"
        className={cn('flex min-h-svh w-full flex-col md:flex-row', className)}
        {...props}
      />
    </Context>
  );
}

/** Beside the page, or in a sheet that {@link SidebarTrigger} opens when the window is narrow.
 * Following a link closes the sheet. */
function Sidebar({ title, children }: { title: string; children: ReactNode }) {
  const { open, setOpen } = useContext(Context);
  if (useIsMobile())
    return (
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="left"
          className="gap-0 bg-sidebar"
          onClick={(event) => {
            if ((event.target as Element).closest('a')) setOpen(false);
          }}
        >
          <SheetTitle className="sr-only">{title}</SheetTitle>
          {children}
        </SheetContent>
      </Sheet>
    );
  return (
    <div
      data-slot="sidebar"
      className="sticky top-0 flex h-svh w-64 max-md:hidden shrink-0 flex-col border-r bg-sidebar text-sm"
    >
      {children}
    </div>
  );
}

/** Opens the sidebar of a narrow window. */
function SidebarTrigger({ className, ...props }: ComponentProps<typeof Button>) {
  const { open, setOpen } = useContext(Context);
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label="Menu"
      aria-expanded={open}
      className={cn('md:hidden', className)}
      onClick={() => setOpen(true)}
      {...props}
    >
      <MenuIcon />
    </Button>
  );
}

function SidebarHeader({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-header"
      className={cn('flex h-14 shrink-0 items-center px-4', className)}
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
    <div data-slot="sidebar-group" className="flex flex-col pb-2">
      <p className="flex h-8 items-center px-2 text-xs font-medium text-muted-foreground">
        {label}
      </p>
      <SidebarMenu>{children}</SidebarMenu>
    </div>
  );
}

function SidebarMenu({ className, ...props }: ComponentProps<'ul'>) {
  return (
    <ul data-slot="sidebar-menu" className={cn('flex flex-col gap-0.5', className)} {...props} />
  );
}

function SidebarMenuSub({ className, ...props }: ComponentProps<'ul'>) {
  return (
    <ul
      data-slot="sidebar-menu-sub"
      className={cn('my-0.5 ml-4 flex flex-col gap-0.5 border-l pl-2', className)}
      {...props}
    />
  );
}

/** One link or button. The link of the current page (`aria-current="page"`) stands out. */
function SidebarMenuButton({ className, render, ...props }: useRender.ComponentProps<'button'>) {
  return (
    <li data-slot="sidebar-menu-item">
      {useRender({
        defaultTagName: 'button',
        props: mergeProps<'button'>(
          {
            className: cn(
              'flex min-h-8 w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm text-muted-foreground outline-none hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-foreground/[0.08] aria-[current=page]:font-medium aria-[current=page]:text-foreground [&>svg]:size-4 [&>svg]:shrink-0',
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
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuSub,
  SidebarProvider,
  SidebarTrigger,
};
