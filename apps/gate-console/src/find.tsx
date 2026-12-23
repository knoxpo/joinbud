// Finds a page, an environment or a feature by its name.
import type { FeatureManifest } from '@joinbud/gate';
import { useInject, useSignalValue } from '@joinbud/react';
import { RouterLink } from '@joinbud/react/router';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@joinbud/ui/dialog';
import { SearchInput } from '@joinbud/ui/form-fields';
import { Muted } from '@joinbud/ui/page';
import { SearchIcon } from 'lucide-react';
import { type KeyboardEvent, type ReactElement, useRef, useState } from 'react';
import { Projects, Session, useLoad } from './api.ts';
import type { usePlace } from './navigate.ts';
import { projectHref, scopeHref } from './scope.tsx';

type Place = ReturnType<typeof usePlace>;
type Target = readonly [name: string, where: string, href: string];

const pages: readonly (readonly [name: string, path?: string])[] = [
  ['Features'],
  ['Lifecycle'],
  ['Compare'],
  ['Attributes', 'targeting'],
  ['Capabilities', 'targeting/capabilities'],
  ['Rules', 'targeting/rules'],
  ['Labs'],
  ['Relations'],
  ['Visibility'],
  ['Test'],
  ['Environments'],
  ['Tenants'],
  ['Pipelines'],
  ['Integrations'],
  ['Audit log', 'audit'],
  ['Settings'],
];

function useTargets({ project, environment, tenant }: Place): readonly Target[] {
  const session = useInject(Session);
  const admin = useSignalValue(session.user)?.admin;
  const overview = useSignalValue(useInject(Projects).value);
  const { value: features = [] } = useLoad(`find ${project}`, async () => {
    if (project === undefined) return [];
    const path = `/admin/projects/${encodeURIComponent(project)}/definitions`;
    const { definitions } = await session.send<{ definitions: FeatureManifest }>('GET', path);
    return Object.keys(definitions.features);
  });
  return [
    ...(project === undefined ? [] : features).map(
      (name): Target => [
        name,
        `Feature in ${environment ?? project}`,
        environment === undefined
          ? projectHref(project ?? '', `/features/${encodeURIComponent(name)}`)
          : scopeHref(
              { project: project ?? '', environment, tenant },
              `features/${encodeURIComponent(name)}`,
            ),
      ],
    ),
    ...(overview?.projects ?? []).flatMap(({ name, environments }): Target[] => [
      [name, 'Project', projectHref(name)],
      ...environments.map(
        (one): Target => [
          one.name,
          `Environment of ${name}`,
          scopeHref({ project: name, environment: one.name }),
        ],
      ),
      ...pages.map(
        ([page, path = page.toLowerCase()]): Target => [
          page,
          `Project ${name}`,
          projectHref(name, `/${path}`),
        ],
      ),
    ]),
    ['Projects', 'Page', '/'],
    ...(admin
      ? ([
          ['People', 'Page', '/people'],
          ['API keys', 'Page', '/keys'],
          ['Journal', 'Page', '/journal'],
        ] as const)
      : []),
    ['Account settings', 'Page', '/account'],
  ];
}

function Results({ place, close }: { place: Place; close: () => void }) {
  const [text, setText] = useState('');
  const list = useRef<HTMLUListElement>(null);
  const words = text.toLowerCase().split(/\s+/);
  const found = useTargets(place).filter(([name, where]) =>
    words.every((word) => `${name} ${where}`.toLowerCase().includes(word)),
  );
  /** Up and down go through the links, and Enter in the input takes the first one. */
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const links = [...(list.current?.querySelectorAll('a') ?? [])];
    const at = links.indexOf(document.activeElement as HTMLAnchorElement);
    if (event.key === 'Enter' && at < 0) links[0]?.click();
    else if (event.key === 'ArrowDown') links[at + 1]?.focus();
    else if (event.key === 'ArrowUp' && at > 0) links[at - 1]?.focus();
    else if (event.key === 'ArrowUp')
      event.currentTarget.querySelector<HTMLElement>('input')?.focus();
    else return;
    event.preventDefault();
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys only move between the links.
    <div className="flex min-h-0 flex-col" onKeyDown={onKeyDown}>
      <SearchInput label="Find" className="border-b p-3" value={text} onChange={setText} />
      <p role="status" className="sr-only">
        {found.length} found
      </p>
      {found.length === 0 && <Muted className="p-6 text-center">Nothing has this name.</Muted>}
      <ul ref={list} className="min-h-0 overflow-y-auto p-2 empty:hidden" aria-label="Found">
        {found.map(([name, where, href]) => (
          <li key={href}>
            <RouterLink
              href={href}
              onClick={close}
              className="flex min-h-9 items-center justify-between gap-3 rounded-md px-3 py-1.5 outline-none hover:bg-foreground/5 focus-visible:bg-foreground/10"
            >
              <span className="min-w-0 truncate">{name}</span>
              <span className="shrink-0 text-muted-foreground">{where}</span>
            </RouterLink>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Find({ place, trigger }: { place: Place; trigger: ReactElement }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={trigger as never}>
        <SearchIcon className="size-4 text-muted-foreground" />
        Find
      </DialogTrigger>
      <DialogContent
        showCloseButton={false}
        className="top-4 flex max-h-[min(28rem,calc(100dvh-2rem))] translate-y-0 flex-col gap-0 overflow-hidden p-0 sm:top-[15vh]"
      >
        <DialogTitle className="sr-only">Find a page or a feature</DialogTitle>
        <Results place={place} close={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
