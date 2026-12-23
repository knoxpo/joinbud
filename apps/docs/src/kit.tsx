import { type ReactNode, useId } from 'react';

/*
 * Parts that the demos in `demos/` are built from. State is always written out as text too, so
 * that no demo depends on colour alone, and every control is a native one.
 */

export type Tone = 'on' | 'warn' | 'off' | 'info' | 'accent' | 'idle';

/** A short state, such as "Enabled" or "Not loaded". */
export function Badge({ tone = 'idle', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className="jb-badge" data-tone={tone}>
      {children}
    </span>
  );
}

/** A labelled box. `tone` colours its edge; `dim` marks a part that is not involved. */
export function Panel({
  title,
  note,
  aside,
  tone = 'idle',
  dim = false,
  children,
}: {
  title?: ReactNode;
  note?: ReactNode;
  aside?: ReactNode;
  tone?: Tone;
  dim?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="jb-panel" data-tone={tone} data-dim={dim || undefined}>
      {(title || aside) && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <span className="min-w-0 text-sm font-medium">{title}</span>
          {aside}
        </div>
      )}
      {note && <p className="text-xs text-fd-muted-foreground">{note}</p>}
      {children}
    </div>
  );
}

/** An arrow between two panels, decoration only. */
export function Arrow({ children = '↓' }: { children?: ReactNode }) {
  return (
    <div aria-hidden="true" className="py-0.5 text-center text-xs text-fd-muted-foreground">
      {children}
    </div>
  );
}

/** An on/off setting. */
export function Switch({
  label,
  note,
  checked,
  disabled,
  onChange,
}: {
  label: ReactNode;
  note?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="min-w-0">
        <label htmlFor={id} className="block text-sm font-medium">
          {label}
        </label>
        {note && <span className="block text-xs text-fd-muted-foreground">{note}</span>}
      </span>
      <input
        id={id}
        type="checkbox"
        role="switch"
        aria-checked={checked}
        className="jb-switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
    </div>
  );
}

/** One choice out of a few, as a row of segments. */
export function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly (T | readonly [value: T, label: string])[];
  value: T;
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-xs font-medium text-fd-muted-foreground">{label}</legend>
      <div className="jb-choice">
        {options.map((option) => {
          const [key, text] = typeof option === 'string' ? [option, option] : option;
          return (
            <label key={key}>
              <input
                type="radio"
                name={name}
                checked={key === value}
                onChange={() => onChange(key as T)}
              />
              {text}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** A number picked with a slider. */
export function Range({
  label,
  value,
  min = 0,
  max,
  step = 1,
  format = String,
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max: number;
  step?: number;
  format?: (value: number) => string;
  onChange: (value: number) => void;
}) {
  const id = useId();
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <output htmlFor={id} className="text-lg font-semibold tabular-nums text-fd-primary">
          {format(value)}
        </output>
      </div>
      <input
        id={id}
        type="range"
        className="mt-1 w-full accent-fd-primary"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={format(value)}
        onChange={(event) => onChange(event.target.valueAsNumber)}
      />
    </div>
  );
}

/** A text input. */
export function TextField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-fd-muted-foreground">
        {label}
      </label>
      <input
        id={id}
        className="w-full rounded-md border bg-fd-background px-2.5 py-1.5 font-mono text-sm"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

/** Something the reader does, such as "Publish" or "Add 10 rows". */
export function Action({
  children,
  disabled,
  onClick,
}: {
  children: ReactNode;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className="jb-action" disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

/** The outcome of the reader's last change, announced to screen readers. */
export function Result({
  title,
  tone = 'idle',
  aside,
  children,
}: {
  title: ReactNode;
  tone?: Tone;
  aside?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div role="status">
      <Panel title={title} tone={tone} aside={aside}>
        {children && <div className="text-xs text-fd-muted-foreground">{children}</div>}
      </Panel>
    </div>
  );
}

/** A value, configuration or log as code. */
export function Output({ label, children }: { label: string; children: string }) {
  return (
    <div className="min-w-0 rounded-lg border bg-fd-background p-3">
      <p className="mb-1 text-xs text-fd-muted-foreground">{label}</p>
      <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-5">{children}</pre>
    </div>
  );
}

/** Side by side when the illustration is wide enough, stacked on a phone. */
export function Columns({ children, count = 2 }: { children: ReactNode; count?: 2 | 3 }) {
  return (
    <div className={`grid gap-3 ${count === 3 ? '@md:grid-cols-3' : '@lg:grid-cols-2'}`}>
      {children}
    </div>
  );
}
