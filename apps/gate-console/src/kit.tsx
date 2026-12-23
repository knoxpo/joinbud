import type { FormActions } from '@joinbud/forms';
import { handleSubmit } from '@joinbud/forms/react';
import { useSignalValue } from '@joinbud/react';
import { RouterLink } from '@joinbud/react/router';
import { Alert, AlertDescription } from '@joinbud/ui/alert';
import { Button } from '@joinbud/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogTitle,
  DialogTrigger,
} from '@joinbud/ui/dialog';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@joinbud/ui/empty';
import { FieldGroup } from '@joinbud/ui/field';
import { LabelledField } from '@joinbud/ui/form-fields';
import { Input } from '@joinbud/ui/input';
import { Actions, Muted } from '@joinbud/ui/page';
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@joinbud/ui/sheet';
import { cn } from '@joinbud/ui/utils';
import { CircleAlertIcon, PlusIcon } from 'lucide-react';
import {
  createContext,
  type ReactNode,
  type SubmitEvent,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import type { Loaded } from './api.ts';
import { InputError } from './policy.ts';
import { explain, sayIssue } from './words.ts';

/** Keeps a form alive for as long as the component is shown. */
export function useForm<F extends Pick<FormActions<unknown>, 'activate' | 'deactivate'>>(
  create: () => F,
): F {
  const [model] = useState(create);
  useEffect(() => {
    model.activate();
    return () => model.deactivate();
  }, [model]);
  return model;
}

type Path = InputError['path'];

/** Open the closed parts of a form that have a mistake, and go there if nothing else has one. */
function reveal(form: HTMLElement, issues: readonly { readonly nodeId: string }[]) {
  const wrong = issues.map(({ nodeId }) => nodeId);
  const inputs = [...form.querySelectorAll<HTMLElement>('[data-joinbud-field]')].filter(
    (input) => wrong.includes(input.dataset.joinbudField ?? '') && input.closest('[hidden]'),
  );
  // At once, because an input in a closed part cannot have the focus.
  flushSync(() => {
    for (const input of inputs)
      for (
        let part = input.closest('[hidden]');
        part;
        part = part.parentElement?.closest('[hidden]') ?? null
      )
        // What a browser sends when its own search finds something there.
        part.dispatchEvent(new Event('beforematch'));
  });
  const at = (document.activeElement as HTMLElement | null)?.dataset.joinbudField;
  if (!wrong.includes(at ?? '')) inputs[0]?.focus();
}

/** A form schema from a function that throws {@link InputError}. */
export const reading = <I, O>(read: (input: I) => O) => ({
  '~standard': {
    version: 1 as const,
    vendor: 'joinbud-gate-console',
    types: undefined as unknown as { readonly input: I; readonly output: O },
    validate: (input: unknown): { value: O } | { issues: { message: string; path: Path }[] } => {
      try {
        return { value: read(input as I) };
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        return { issues: [{ message: error.message, path: error.path }] };
      }
    },
  },
});

/** Throws when a text input was left empty. */
export function need(input: object, ...names: string[]) {
  for (const name of names)
    if (!String((input as Record<string, unknown>)[name]).trim())
      throw new InputError([name], 'Fill this in.');
}

/** The link of a row that names it. */
export const nameLink = 'font-medium underline-offset-4 hover:underline';

/** What a list shows instead of entries. */
export const Nothing = ({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) => (
  <Empty className="border bg-card">
    <EmptyHeader>
      <EmptyMedia variant="icon">{icon}</EmptyMedia>
      <EmptyTitle>{title}</EmptyTitle>
      <EmptyDescription className="flex flex-col gap-2">{children}</EmptyDescription>
    </EmptyHeader>
  </Empty>
);

/** Pages that belong together. Each has an address, so the tabs are links. */
export const Tabs = ({
  label,
  tabs,
}: {
  label: string;
  tabs: readonly (readonly [href: string, name: string])[];
}) => (
  <nav aria-label={label} className="-mt-3 flex gap-1 border-b">
    {tabs.map(([href, name]) => (
      <RouterLink
        key={href}
        href={href}
        // Also when the address has more after a question mark.
        {...(location.pathname === new URL(href, location.href).pathname
          ? { 'aria-current': 'page' as const }
          : {})}
        className="-mb-px rounded-t-md border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:border-foreground aria-[current=page]:font-medium aria-[current=page]:text-foreground"
      >
        {name}
      </RouterLink>
    ))}
  </nav>
);

/** Gives the browser a file to save. */
export function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  // After the browser has taken it.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Something that went wrong, or needs attention. */
export const Warn = ({ children }: { children: ReactNode }) => (
  <Alert variant="destructive" className="border-destructive/30 bg-destructive-muted">
    <CircleAlertIcon />
    <AlertDescription className="flex flex-col gap-1">{children}</AlertDescription>
  </Alert>
);

export const Issues = ({ issues }: { issues: readonly Parameters<typeof sayIssue>[0][] }) => (
  <ul className="ml-4 list-disc">
    {issues.map((issue) => (
      <li key={sayIssue(issue)}>{sayIssue(issue)}</li>
    ))}
  </ul>
);

export function Problem({ error }: { error: unknown }) {
  if (!error) return null;
  const { text, issues } = explain(error);
  return (
    <Warn>
      <p>{text}</p>
      {issues.length > 0 && <Issues issues={issues} />}
    </Warn>
  );
}

/** Runs one action at a time and keeps its failure. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const run = async (action: () => Promise<unknown>) => {
    if (busy) return false;
    setBusy(true);
    setError(undefined);
    try {
      await action();
      return true;
    } catch (failure) {
      setError(failure);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, clear: () => setError(undefined) };
}

/** Loads older pages on demand. */
export function useOlder<T>(more: (last: T) => Promise<readonly T[]>) {
  const [older, setOlder] = useState<readonly T[]>([]);
  const [done, setDone] = useState(false);
  const { busy, error, run } = useAction();
  const button = (last: T | undefined, first: number) => (
    <>
      <Problem error={error} />
      {last !== undefined && !done && first >= 100 && (
        <Button
          variant="outline"
          className="self-start"
          disabled={busy}
          onClick={() =>
            run(async () => {
              const page = await more(last);
              setDone(page.length < 100);
              setOlder([...older, ...page]);
            })
          }
        >
          Show older
        </Button>
      )}
    </>
  );
  return { older, button };
}

/** Closes the panel that a form is in. */
const Panel = createContext<(() => void) | undefined>(undefined);

/** A button that opens a form beside the page. The form closes it when it has saved, and nothing
 * else but Cancel, the cross and Escape do, so that a stray click loses no input. */
export function Create({
  label,
  title = label,
  hint,
  tone = 'outline',
  compact,
  plain,
  children,
}: {
  label: string;
  title?: string;
  hint?: ReactNode;
  tone?: 'default' | 'outline';
  /** Shows only the plus on a phone. */
  compact?: boolean;
  /** Shows this text without a plus, for something that exists. */
  plain?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen} disablePointerDismissal>
      <SheetTrigger render={<Button variant={tone} {...(plain ? { 'aria-label': label } : {})} />}>
        {plain ?? (
          <>
            <PlusIcon />
            <span className={compact ? 'max-sm:sr-only' : undefined}>{label}</span>
          </>
        )}
      </SheetTrigger>
      <SheetContent className="gap-0">
        <SheetHeader className="border-b p-6 pr-12">
          <SheetTitle className="text-lg">{title}</SheetTitle>
          {hint && <SheetDescription>{hint}</SheetDescription>}
        </SheetHeader>
        <Panel value={() => setOpen(false)}>{children}</Panel>
      </SheetContent>
    </Sheet>
  );
}

export function Form<O>({
  model,
  save,
  submit,
  children,
}: {
  model: FormActions<O>;
  save: (value: O) => Promise<unknown>;
  submit: string;
  children: ReactNode;
}) {
  const { error, run } = useAction();
  const busy = useSignalValue(model.submitting);
  const close = useContext(Panel);
  const element = useRef<HTMLFormElement>(null);
  const onSubmit = handleSubmit(
    model,
    async (value) => {
      if (await run(() => save(value))) close?.();
    },
    (result) => {
      if ('issues' in result && element.current) reveal(element.current, result.issues);
    },
  );
  if (close)
    return (
      <form ref={element} noValidate onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto p-6">
          <FieldGroup>
            {children}
            <Problem error={error} />
          </FieldGroup>
        </div>
        <div className="flex justify-end gap-2 border-t p-4">
          <SheetClose render={<Button variant="outline" />}>Cancel</SheetClose>
          <Button type="submit" disabled={busy}>
            {submit}
          </Button>
        </div>
      </form>
    );
  return (
    <form ref={element} noValidate onSubmit={onSubmit}>
      <FieldGroup>
        {children}
        <Problem error={error} />
        <Actions>
          <Button type="submit" disabled={busy}>
            {submit}
          </Button>
        </Actions>
      </FieldGroup>
    </form>
  );
}

/** A button that asks for a reason, or for nothing but a confirmation, before it acts. */
export function Ask({
  label,
  title,
  children,
  reason = 'Reason',
  optional = false,
  tone = 'outline',
  extra,
  act,
}: {
  label: string;
  title: string;
  /** What will happen. */
  children: ReactNode;
  /** Label of the text, or null for none. */
  reason?: string | null;
  optional?: boolean;
  tone?: 'default' | 'outline' | 'destructive';
  /** One more input, such as a time. */
  extra?: ReactNode;
  act: (reason: string, form: FormData) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const { busy, error, run, clear } = useAction();
  const id = useId();
  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (await run(() => act(String(data.get('reason') ?? ''), data))) setOpen(false);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) clear();
        setOpen(next);
      }}
    >
      <DialogTrigger render={<Button variant={tone} className="w-fit" />}>{label}</DialogTrigger>
      <DialogContent showCloseButton={false}>
        <form onSubmit={submit} className="flex min-w-0 flex-col gap-4">
          <DialogTitle>{title}</DialogTitle>
          <div className="flex flex-col gap-3 text-muted-foreground">{children}</div>
          {extra}
          {reason !== null && (
            <LabelledField id={id} label={optional ? `${reason} (optional)` : reason}>
              <Input id={id} name="reason" required={!optional} maxLength={2000} />
            </LabelledField>
          )}
          <Problem error={error} />
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
            <Button
              type="submit"
              variant={tone === 'destructive' ? 'destructive' : 'default'}
              disabled={busy}
            >
              {label}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Shows something that is loaded, or why it is not there. */
export function Show<T>({
  loaded,
  children,
}: {
  loaded: Loaded<T>;
  children: (value: T) => ReactNode;
}) {
  const { value, error } = loaded;
  return (
    <>
      <Problem error={error} />
      {value !== undefined ? children(value) : !error && <Muted>Loading…</Muted>}
    </>
  );
}

/** Lines of two descriptions, with what was removed and added. */
export function Difference({
  before,
  after,
}: {
  before: readonly string[];
  after: readonly string[];
}) {
  const gone = before.filter((line) => !after.includes(line));
  const line = (text: string, i: number, change?: 'Before' | 'After') => {
    const Text = change === 'Before' ? 'del' : change === 'After' ? 'ins' : 'span';
    return (
      <li
        key={`${change} ${i}`}
        className={cn(
          'flex gap-2 px-3 py-1.5',
          change === 'Before' && 'bg-destructive-muted',
          change === 'After' && 'bg-success-muted',
        )}
      >
        {change && (
          <span
            className={cn(
              'w-14 shrink-0 text-xs leading-5 font-medium',
              change === 'Before' ? 'text-destructive' : 'text-success',
            )}
          >
            {change}:
          </span>
        )}
        <Text className="min-w-0 whitespace-pre-wrap [ins]:no-underline">{text}</Text>
      </li>
    );
  };
  return (
    <ul className="overflow-hidden rounded-lg border text-sm text-foreground">
      {gone.map((text, i) => line(text, i, 'Before'))}
      {after.map((text, i) => line(text, i, before.includes(text) ? undefined : 'After'))}
    </ul>
  );
}
