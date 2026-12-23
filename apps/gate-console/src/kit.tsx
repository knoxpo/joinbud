import type { FormActions, FormNode } from '@joinbud/forms';
import {
  checkboxInput,
  handleSubmit,
  selectInput,
  useField,
  useTextInput,
} from '@joinbud/forms/react';
import { useSignalValue } from '@joinbud/react';
import {
  type ReactNode,
  type SubmitEvent,
  type TextareaHTMLAttributes,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import type { Loaded } from './api.ts';
import { InputError } from './policy.ts';
import { explain, sayIssue } from './words.ts';

interface FieldProps<T> {
  readonly node: FormNode<T>;
  readonly label: string;
  readonly hint?: ReactNode;
}

function Frame({
  binding,
  label,
  hint,
  children,
}: Omit<FieldProps<unknown>, 'node'> & {
  binding: { control: { id: string }; errorId: string; messages: readonly string[] };
  children: ReactNode;
}) {
  return (
    <div className="field">
      <label htmlFor={binding.control.id}>{label}</label>
      {children}
      {hint && <p className="hint">{hint}</p>}
      {binding.messages.length > 0 && (
        <p id={binding.errorId} className="error">
          {binding.messages.join(' ')}
        </p>
      )}
    </div>
  );
}

export function Text({
  node,
  label,
  hint,
  type = 'text',
  ...rest
}: FieldProps<string> & {
  type?: 'text' | 'password' | 'datetime-local' | 'date';
  autoComplete?: string;
  inputMode?: 'decimal';
  list?: string;
}) {
  const binding = useField(node);
  const input = useTextInput(binding);
  return (
    <Frame binding={binding} label={label} hint={hint}>
      <input
        spellCheck={false}
        {...input}
        {...rest}
        type={type}
        {...(type === 'datetime-local' ? { step: 1 } : {})}
      />
    </Frame>
  );
}

export function Area({ node, label, hint, rows = 4 }: FieldProps<string> & { rows?: number }) {
  const binding = useField(node);
  const { type: _, ...input } = useTextInput(binding);
  return (
    <Frame binding={binding} label={label} hint={hint}>
      <textarea
        spellCheck={false}
        rows={rows}
        {...(input as unknown as TextareaHTMLAttributes<HTMLTextAreaElement>)}
      />
    </Frame>
  );
}

export type Options = readonly (string | readonly [value: string, label: string])[];
export function Select({ node, label, hint, options }: FieldProps<string> & { options: Options }) {
  const binding = useField(node);
  return (
    <Frame binding={binding} label={label} hint={hint}>
      <select {...selectInput(binding)}>
        {options.map((option) => {
          const [value, text] = typeof option === 'string' ? [option, option] : option;
          return (
            <option key={value} value={value}>
              {text}
            </option>
          );
        })}
      </select>
    </Frame>
  );
}

export function Check({ node, label, hint }: FieldProps<boolean>) {
  const binding = useField(node);
  return (
    <div className="check">
      <input {...checkboxInput(binding)} />
      <label htmlFor={binding.control.id}>{label}</label>
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}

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

export function Problem({ error }: { error: unknown }) {
  if (!error) return null;
  const { text, issues } = explain(error);
  return (
    <div role="alert" className="problem">
      <p>{text}</p>
      {issues.length > 0 && (
        <ul>
          {issues.map((issue) => (
            <li key={sayIssue(issue)}>{sayIssue(issue)}</li>
          ))}
        </ul>
      )}
    </div>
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
  return { busy, error, run };
}

export function Form<O>({
  model,
  save,
  submit,
  children,
  after,
}: {
  model: FormActions<O>;
  save: (value: O) => Promise<unknown>;
  submit: string;
  children: ReactNode;
  after?: ReactNode;
}) {
  const { error, run } = useAction();
  const busy = useSignalValue(model.submitting);
  return (
    <form noValidate onSubmit={handleSubmit(model, (value) => run(() => save(value)))}>
      {children}
      <Problem error={error} />
      <div className="actions">
        <button type="submit" className="primary" disabled={busy}>
          {submit}
        </button>
        {after}
      </div>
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
  tone,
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
  tone?: 'primary' | 'danger';
  /** One more input, such as a time. */
  extra?: ReactNode;
  act: (reason: string, form: FormData) => Promise<unknown>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const { busy, error, run } = useAction();
  const id = useId();
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  // The event of closing comes later, and the button may be pressed again before it.
  const show = () => (open ? dialog.current?.showModal() : setOpen(true));
  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (await run(() => act(String(data.get('reason') ?? ''), data))) dialog.current?.close();
  };
  return (
    <>
      <button type="button" className={tone} onClick={show}>
        {label}
      </button>
      {open && (
        <dialog
          ref={dialog}
          aria-labelledby={`${id}-title`}
          onClose={() => setOpen(dialog.current?.open ?? false)}
        >
          <form onSubmit={submit}>
            <h2 id={`${id}-title`}>{title}</h2>
            {children}
            {extra}
            {reason !== null && (
              <div className="field">
                <label htmlFor={id}>{optional ? `${reason} (optional)` : reason}</label>
                <input id={id} name="reason" required={!optional} maxLength={2000} />
              </div>
            )}
            <Problem error={error} />
            <div className="actions">
              <button type="submit" className={tone ?? 'primary'} disabled={busy}>
                {label}
              </button>
              <button type="button" onClick={() => dialog.current?.close()}>
                Cancel
              </button>
            </div>
          </form>
        </dialog>
      )}
    </>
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
      {value !== undefined ? children(value) : !error && <p className="quiet">Loading…</p>}
    </>
  );
}

export function Title({ children, side }: { children: ReactNode; side?: ReactNode }) {
  return (
    <header className="title">
      <h1 tabIndex={-1}>{children}</h1>
      {side && <div className="actions">{side}</div>}
    </header>
  );
}

export function Section({
  title,
  children,
  hint,
}: {
  title: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {hint && <p className="hint">{hint}</p>}
      {children}
    </section>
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
  return (
    <ul className="difference">
      {gone.map((line) => (
        <li key={`-${line}`} className="removed">
          <span className="sign">Before:</span> <del>{line}</del>
        </li>
      ))}
      {after.map((line) =>
        before.includes(line) ? (
          <li key={line}>{line}</li>
        ) : (
          <li key={line} className="added">
            <span className="sign">After:</span> <ins>{line}</ins>
          </li>
        ),
      )}
    </ul>
  );
}

/** Text to copy, such as a link that is shown once. */
export function Copy({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const id = useId();
  return (
    <div className="field copy">
      <label htmlFor={id}>{label}</label>
      <div>
        <input id={id} readOnly value={text} onFocus={(event) => event.currentTarget.select()} />
        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard.writeText(text);
            setCopied(true);
          }}
        >
          Copy
        </button>
      </div>
      <p role="status" className="hint">
        {copied ? 'Copied.' : ''}
      </p>
    </div>
  );
}
