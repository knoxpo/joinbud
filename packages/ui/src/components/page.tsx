// What pages are made of: a header, sections, lists, facts, and parts that open.
import { ChevronRightIcon, CopyIcon } from 'lucide-react';
import { type ComponentProps, type ReactNode, useId, useState } from 'react';
import { cn } from '../lib/utils.ts';
import { Button } from './button.tsx';
import { Card, CardAction, CardContent, CardDescription, CardHeader } from './card.tsx';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './collapsible.tsx';
import { LabelledField } from './form-fields.tsx';
import { Input } from './input.tsx';

/** The heading of a page. It can take the focus after a navigation. */
export function PageHeader({
  children,
  description,
  actions,
}: {
  children: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 tabIndex={-1} className="text-2xl font-semibold tracking-tight outline-none">
          {children}
        </h1>
        {description && <p className="max-w-2xl text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <Actions>{actions}</Actions>}
    </header>
  );
}

/** A card with a heading. */
export function Section({
  title,
  hint,
  actions,
  children,
}: {
  title: string;
  hint?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="min-w-0">
      <Card>
        <CardHeader>
          <h2 id={id} className="text-base leading-snug font-semibold tracking-tight">
            {title}
          </h2>
          {hint && <CardDescription className="max-w-2xl">{hint}</CardDescription>}
          {actions && <CardAction>{actions}</CardAction>}
        </CardHeader>
        <CardContent className="flex flex-col gap-4">{children}</CardContent>
      </Card>
    </section>
  );
}

/** Buttons in a row. */
export const Actions = ({ className, ...props }: ComponentProps<'div'>) => (
  <div className={cn('flex flex-wrap items-center gap-2', className)} {...props} />
);

/** Inputs side by side, as many as fit. */
export const FieldGrid = ({ className, ...props }: ComponentProps<'div'>) => (
  <div
    className={cn(
      'grid grid-cols-[repeat(auto-fit,minmax(min(14rem,100%),1fr))] items-start gap-4',
      className,
    )}
    {...props}
  />
);

export const Muted = ({ className, ...props }: ComponentProps<'p'>) => (
  <p className={cn('text-sm text-muted-foreground', className)} {...props} />
);

/** Entries with a line between them. */
export function List({
  ordered,
  className,
  ...props
}: ComponentProps<'ul'> & { ordered?: boolean }) {
  const Tag = ordered ? 'ol' : 'ul';
  return <Tag className={cn('flex flex-col divide-y', className)} {...(props as object)} />;
}
export const ListItem = ({ className, ...props }: ComponentProps<'li'>) => (
  <li
    className={cn('flex min-w-0 flex-col gap-2 py-4 first:pt-0 last:pb-0', className)}
    {...props}
  />
);

/** Names and values. */
export function Facts({
  facts,
}: {
  facts: readonly (readonly [name: string, value: ReactNode])[];
}) {
  return (
    <dl className="grid grid-cols-[repeat(auto-fill,minmax(min(11rem,100%),1fr))] gap-4 text-sm">
      {facts.map(([name, value]) => (
        <div key={name} className="flex flex-col gap-1">
          <dt className="text-muted-foreground">{name}</dt>
          <dd className="font-medium">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Content that a button shows and hides. Its inputs keep their values while it is closed. */
export function Disclosure({
  title,
  defaultOpen,
  children,
}: {
  title: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <Collapsible defaultOpen={defaultOpen} className="w-full">
      <CollapsibleTrigger
        render={<Button variant="ghost" size="sm" className="group -ml-2 text-muted-foreground" />}
      >
        <ChevronRightIcon className="transition-transform group-aria-expanded:rotate-90" />
        {title}
      </CollapsibleTrigger>
      <CollapsibleContent keepMounted className="pt-3">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Text to copy, such as a link that is shown once. */
export function CopyField({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const id = useId();
  return (
    <LabelledField id={id} label={label}>
      <div className="flex gap-2">
        <Input
          id={id}
          readOnly
          value={text}
          className="font-mono"
          onFocus={(event) => event.currentTarget.select()}
        />
        <Button
          variant="outline"
          onClick={async () => {
            await navigator.clipboard.writeText(text);
            setCopied(true);
          }}
        >
          <CopyIcon />
          Copy
        </Button>
      </div>
      <Muted role="status">{copied ? 'Copied.' : ''}</Muted>
    </LabelledField>
  );
}

/** Links to pages that belong together. The link of the current page stands out. */
export const PageLinks = ({ className, ...props }: ComponentProps<'nav'>) => (
  <nav
    className={cn(
      'flex flex-wrap gap-1 [&>a]:-mb-px [&>a]:border-b-2 [&>a]:border-transparent [&>a]:px-3 [&>a]:py-2 [&>a]:text-sm [&>a]:font-medium [&>a]:text-muted-foreground [&>a]:no-underline [&>a:hover]:text-foreground [&>a[aria-current=page]]:border-primary [&>a[aria-current=page]]:text-foreground',
      className,
    )}
    {...props}
  />
);
