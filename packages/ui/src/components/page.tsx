// What pages are made of: a header, sections, lists, facts, and parts that open.
import { ChevronRightIcon, CopyIcon } from 'lucide-react';
import { type ComponentProps, type ReactNode, useId, useState } from 'react';
import { cn } from '../lib/utils.ts';
import { Button } from './button.tsx';
import { Card, CardContent } from './card.tsx';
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

/** A heading with a card below it. `flush` is for lists and tables that reach the edges. */
export function Section({
  title,
  hint,
  actions,
  flush,
  children,
}: {
  title: string;
  hint?: ReactNode;
  actions?: ReactNode;
  flush?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={id} className="text-base font-medium">
            {title}
          </h2>
          {hint && <Muted className="max-w-2xl">{hint}</Muted>}
        </div>
        {actions && <Actions>{actions}</Actions>}
      </div>
      <Card data-flush={flush} className={flush ? 'py-0' : undefined}>
        {flush ? children : <CardContent className="flex flex-col gap-4">{children}</CardContent>}
      </Card>
    </section>
  );
}

/** The icon at the start of an entry. */
export const RowIcon = ({ children }: { children: ReactNode }) => (
  <span className="flex size-8 shrink-0 items-center justify-center rounded-full border text-muted-foreground [&>svg]:size-4">
    {children}
  </span>
);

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
    className={cn(
      'flex min-w-0 flex-col gap-2 py-4 not-in-data-flush:first:pt-0 not-in-data-flush:last:pb-0 in-data-flush:px-4',
      className,
    )}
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
      {/* The panel keeps its own padding while it is closed, so that is on what it contains. */}
      <CollapsibleContent hiddenUntilFound>
        <div className="pt-3">{children}</div>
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

/** Several lines to copy, such as a statement for a database. */
export function CodeBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative">
      <pre className="max-h-96 overflow-auto rounded-lg border bg-muted/50 p-3 pr-20 font-mono text-xs leading-relaxed">
        {text}
      </pre>
      <Button
        variant="outline"
        size="sm"
        className="absolute top-2 right-2"
        onClick={async () => {
          await navigator.clipboard.writeText(text);
          setCopied(true);
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}
