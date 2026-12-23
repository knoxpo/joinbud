import { Popover, PopoverContent, PopoverTrigger } from 'fumadocs-ui/components/ui/popover';
import { Check, ChevronsUpDown, Tag } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { IconTile } from './icons';

/** The site's sections, in header order. */
export const siteLinks = [
  { text: 'Docs', url: '/docs' },
  { text: 'Reference', url: '/docs/api' },
  { text: 'Examples', url: '/docs/examples' },
  { text: 'Changelog', url: '/docs/changelog' },
  { text: 'Contributing', url: '/docs/contributing' },
];

const changelogAnchor = (version: string) => `/docs/changelog#${version.replaceAll('.', '')}`;

/** The section a docs URL belongs to: the longest section URL that prefixes it. */
export function activeSection(pathname: string) {
  const path = pathname.replace(/\/$/, '');
  return siteLinks
    .filter((link) => path === link.url || path.startsWith(`${link.url}/`))
    .sort((a, b) => b.url.length - a.url.length)[0]?.url;
}

export const company = 'https://knoxpo.com';

/** Copyright, licence and version: the last line of the home page and the footer of the docs. */
export function Copyright({ version, className = '' }: { version: string; className?: string }) {
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t pt-6 text-xs text-fd-muted-foreground ${className}`}
    >
      <p>
        Baked with <span className="text-fd-primary">♥</span> in India · © 2026{' '}
        <a href={company} className="hover:text-fd-foreground">
          Knoxpo Solutions
        </a>{' '}
        · MIT or Apache-2.0
      </p>
      <Link to={changelogAnchor(version)} className="font-mono hover:text-fd-foreground">
        v{version}
      </Link>
    </div>
  );
}

/** The released version, linking to its changelog entry. */
export function VersionBadge({ version }: { version: string }) {
  return (
    <Link
      to={changelogAnchor(version)}
      className="ms-2 rounded-full border bg-fd-secondary/60 px-2 py-0.5 font-mono text-[11px] leading-4 text-fd-muted-foreground transition-colors hover:border-fd-primary/50 hover:text-fd-primary"
      title={`Joinbud ${version}: see what changed`}
    >
      v{version}
    </Link>
  );
}

/** Header navigation of the docs: one link per section, with the current section marked. */
export function SectionLinks() {
  const active = activeSection(useLocation().pathname);
  return (
    <nav aria-label="Sections" className="ms-4 flex items-center gap-1 max-lg:hidden">
      {siteLinks.map((link) => (
        <Link
          key={link.url}
          to={link.url}
          aria-current={active === link.url ? 'page' : undefined}
          className="rounded-md px-2.5 py-1.5 text-sm text-fd-muted-foreground transition-colors hover:text-fd-foreground aria-[current=page]:bg-fd-accent aria-[current=page]:font-medium aria-[current=page]:text-fd-foreground"
        >
          {link.text}
        </Link>
      ))}
    </nav>
  );
}

export interface Release {
  version: string;
  /** For example `14 December 2026`. */
  released: string;
}

/**
 * The sidebar's version menu, styled like the module menu above it. Each release opens its
 * changelog entry; the site documents the latest release.
 */
export function VersionMenu({ version, versions }: { version: string; versions: Release[] }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={`Version ${version}`}
        className="flex items-center gap-2 rounded-lg border bg-fd-secondary/50 p-2 text-start text-fd-secondary-foreground transition-colors hover:bg-fd-accent data-[state=open]:bg-fd-accent"
      >
        <span className="size-5 shrink-0">
          <IconTile icon={[Tag, 'var(--color-fd-primary)']} />
        </span>
        <span className="text-sm font-medium">v{version}</span>
        {version === versions[0]?.version && <LatestBadge />}
        <ChevronsUpDown className="ms-auto size-4 shrink-0 text-fd-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent className="flex w-(--radix-popover-trigger-width) flex-col gap-1 p-1">
        {versions.map((release, index) => (
          <Link
            key={release.version}
            to={changelogAnchor(release.version)}
            onClick={close}
            className="flex items-center gap-2 rounded-lg p-1.5 hover:bg-fd-accent hover:text-fd-accent-foreground"
          >
            <span className="size-5 shrink-0 md:mb-auto">
              <IconTile icon={[Tag, 'var(--color-fd-primary)']} />
            </span>
            <span>
              <span className="flex items-center gap-2 text-sm leading-none font-medium">
                v{release.version}
                {index === 0 && <LatestBadge />}
              </span>
              <span className="mt-1 block text-[0.8125rem] text-fd-muted-foreground">
                Released {release.released}
              </span>
            </span>
            <Check
              className={`ms-auto size-3.5 shrink-0 text-fd-primary ${release.version === version ? '' : 'invisible'}`}
            />
          </Link>
        ))}
        <div className="my-0.5 border-t" />
        <Link
          to="/docs/changelog#unreleased"
          onClick={close}
          className="rounded-lg p-1.5 text-[0.8125rem] text-fd-muted-foreground hover:bg-fd-accent hover:text-fd-accent-foreground"
        >
          Unreleased changes
        </Link>
        <a
          href="https://github.com/knoxpo/joinbud/releases"
          className="rounded-lg p-1.5 text-[0.8125rem] text-fd-muted-foreground hover:bg-fd-accent hover:text-fd-accent-foreground"
        >
          All releases on GitHub ↗
        </a>
      </PopoverContent>
    </Popover>
  );
}

function LatestBadge() {
  return (
    <span className="rounded-full bg-fd-primary/15 px-1.5 py-px text-[10px] font-medium text-fd-primary">
      Latest
    </span>
  );
}

/** Section links for narrow screens, where the header has no room for them. */
export function MobileSectionLinks() {
  const active = activeSection(useLocation().pathname);
  return (
    <nav aria-label="Sections" className="flex flex-wrap gap-1 lg:hidden">
      {siteLinks.map((link) => (
        <Link
          key={link.url}
          to={link.url}
          aria-current={active === link.url ? 'page' : undefined}
          className="rounded-md border px-2 py-1 text-xs text-fd-muted-foreground aria-[current=page]:border-fd-primary/40 aria-[current=page]:bg-fd-primary/10 aria-[current=page]:text-fd-primary"
        >
          {link.text}
        </Link>
      ))}
    </nav>
  );
}
