import { Link, useLocation } from 'react-router';

/** The site's sections, in header order. */
export const siteLinks = [
  { text: 'Docs', url: '/docs' },
  { text: 'Reference', url: '/docs/api' },
  { text: 'Examples', url: '/docs/examples' },
  { text: 'Changelog', url: '/docs/changelog' },
  { text: 'Contributing', url: '/docs/contributing' },
];

/** The section a docs URL belongs to: the longest section URL that prefixes it. */
export function activeSection(pathname: string) {
  const path = pathname.replace(/\/$/, '');
  return siteLinks
    .filter((link) => path === link.url || path.startsWith(`${link.url}/`))
    .sort((a, b) => b.url.length - a.url.length)[0]?.url;
}

/** The released version, linking to its changelog entry. */
export function VersionBadge({ version }: { version: string }) {
  return (
    <Link
      to={`/docs/changelog#${version.replaceAll('.', '')}`}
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
