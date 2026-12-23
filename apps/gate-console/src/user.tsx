// The menu of the person who is signed in.
import { useInject, useSignalValue } from '@joinbud/react';
import { RouterLink } from '@joinbud/react/router';
import { buttonVariants } from '@joinbud/ui/button';
import { Muted } from '@joinbud/ui/page';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@joinbud/ui/popover';
import { ThemeSwitch } from '@joinbud/ui/theme';
import {
  BookOpenIcon,
  EllipsisIcon,
  HistoryIcon,
  HomeIcon,
  LifeBuoyIcon,
  LogOutIcon,
  MessageSquareIcon,
  SettingsIcon,
} from 'lucide-react';
import { useState } from 'react';
import { Session } from './api.ts';

const site = 'https://joinbud.knoxpo.com';
const links = [
  ['Feedback', 'https://github.com/knoxpo/joinbud/issues/new', MessageSquareIcon],
  ['Home page', site, HomeIcon],
  ['Changelog', `${site}/docs/changelog/`, HistoryIcon],
  ['Help', `${site}/docs/gate/self-hosting/`, LifeBuoyIcon],
  ['Docs', `${site}/docs/gate/`, BookOpenIcon],
] as const;

const row =
  'flex min-h-9 w-full items-center justify-between gap-3 rounded-md px-3 outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring [&>svg]:size-4 [&>svg]:text-muted-foreground';

export function UserMenu() {
  const session = useInject(Session);
  const user = useSignalValue(session.user);
  const [open, setOpen] = useState(false);
  const external = ([label, href, Icon]: (typeof links)[number]) => (
    <li key={href}>
      <a className={row} href={href} target="_blank" rel="noreferrer">
        {label}
        <Icon />
      </a>
    </li>
  );
  const [feedback, ...others] = links;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className="flex min-h-10 w-full items-center gap-3 rounded-md px-2 text-left outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring">
        <span
          aria-hidden
          className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground uppercase"
        >
          {user?.name.slice(0, 1)}
        </span>
        <span className="min-w-0 flex-1 truncate">
          <span className="sr-only">Account of </span>
          {user?.name}
        </span>
        <EllipsisIcon className="size-4 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent side="top" align="start" sideOffset={8}>
        <div className="flex items-center justify-between gap-3 border-b py-3 pr-3 pl-5">
          <div className="min-w-0">
            <PopoverTitle className="truncate">{user?.name}</PopoverTitle>
            <Muted>{user?.admin ? 'Administrator' : 'Member'}</Muted>
          </div>
          <RouterLink
            href="/account"
            aria-label="Account settings"
            className={buttonVariants({ variant: 'ghost', size: 'icon' })}
            onClick={() => setOpen(false)}
          >
            <SettingsIcon />
          </RouterLink>
        </div>
        <ul className="p-2">
          {external(feedback)}
          <li className="flex min-h-9 items-center justify-between pr-2 pl-3">
            <span aria-hidden>Theme</span>
            <ThemeSwitch />
          </li>
          {others.map(external)}
          <li>
            <button type="button" className={row} onClick={() => void session.signOut()}>
              Log out
              <LogOutIcon />
            </button>
          </li>
        </ul>
      </PopoverContent>
    </Popover>
  );
}
