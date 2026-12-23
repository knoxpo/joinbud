// Labelled inputs. The ones that take a `node` are bound to a form of @joinbud/forms.
import type { FormNode } from '@joinbud/forms';
import { type FieldBinding, useField, useTextInput } from '@joinbud/forms/react';
import { ChevronsUpDownIcon, SearchIcon } from 'lucide-react';
import { type ComponentProps, type ReactNode, type TextareaHTMLAttributes, useId } from 'react';
import { cn } from '../lib/utils.ts';
import { Checkbox } from './checkbox.tsx';
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from './field.tsx';
import { Input } from './input.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select.tsx';
import { Textarea } from './textarea.tsx';

/** The label, hint and error around one input. */
export function LabelledField({
  id,
  label,
  hint,
  error,
  errorId,
  hideLabel,
  className,
  children,
}: {
  /** Id of the input. */
  id: string;
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  errorId?: string;
  /** Keep the label for screen readers only. */
  hideLabel?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Field data-invalid={Boolean(error)} className={className}>
      <FieldLabel htmlFor={id} className={hideLabel ? 'sr-only' : undefined}>
        {label}
      </FieldLabel>
      {children}
      {hint && <FieldDescription>{hint}</FieldDescription>}
      {error && <FieldError id={errorId}>{error}</FieldError>}
    </Field>
  );
}

const frame = ({ control, errorId, messages }: FieldBinding<never> | FieldBinding<string>) => ({
  id: control.id,
  errorId,
  error: messages.join(' ') || undefined,
});

interface NodeProps<T> {
  readonly node: FormNode<T>;
  readonly label: string;
  readonly hint?: ReactNode;
}

export function TextField({
  node,
  label,
  hint,
  type = 'text',
  ...rest
}: NodeProps<string> & {
  type?: 'text' | 'password';
  autoComplete?: string;
  inputMode?: 'decimal';
}) {
  const binding = useField(node);
  const input = useTextInput(binding);
  return (
    <LabelledField {...frame(binding)} label={label} hint={hint}>
      <Input spellCheck={false} {...input} {...rest} type={type} />
    </LabelledField>
  );
}

export function AreaField({ node, label, hint, rows = 4 }: NodeProps<string> & { rows?: number }) {
  const binding = useField(node);
  const { type: _, ...input } = useTextInput(binding);
  return (
    <LabelledField {...frame(binding)} label={label} hint={hint}>
      <Textarea
        spellCheck={false}
        rows={rows}
        className="max-h-96 font-mono md:text-xs"
        {...(input as unknown as TextareaHTMLAttributes<HTMLTextAreaElement>)}
      />
    </LabelledField>
  );
}

export type Options = readonly (string | readonly [value: string, label: string])[];

/** A select that is not bound to a form node. */
export function Choice({
  id: given,
  label,
  hint,
  error,
  errorId,
  hideLabel,
  className,
  plain,
  options,
  value,
  defaultValue,
  name,
  onChange,
  ...trigger
}: Omit<ComponentProps<typeof LabelledField>, 'id' | 'children'> &
  Pick<ComponentProps<typeof SelectTrigger>, 'aria-describedby' | 'aria-invalid' | 'onBlur'> & {
    id?: string;
    options: Options;
    value?: string;
    defaultValue?: string;
    /** Name in the data of a native form. */
    name?: string;
    disabled?: boolean;
    /** Only the text and an arrow, for a bar. */
    plain?: boolean;
    onChange?: (value: string) => void;
  }) {
  const own = useId();
  const id = given ?? own;
  const items = options.map((option) =>
    typeof option === 'string'
      ? { value: option, label: option }
      : { value: option[0], label: option[1] },
  );
  return (
    <LabelledField {...{ id, label, hint, error, errorId, hideLabel, className }}>
      <Select
        items={items}
        name={name}
        value={value}
        defaultValue={defaultValue}
        onValueChange={(next) => onChange?.(next ?? '')}
      >
        <SelectTrigger
          id={id}
          className={cn(
            'w-full data-placeholder:text-foreground',
            plain &&
              'border-transparent bg-transparent font-medium hover:bg-muted dark:bg-transparent',
          )}
          {...(plain ? { icon: ChevronsUpDownIcon } : {})}
          {...trigger}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </LabelledField>
  );
}

/** A few choices side by side, of which one is taken. */
export function Segments({
  label,
  hideLabel,
  value,
  onChange,
  options,
}: {
  label: string;
  hideLabel?: boolean;
  value: string;
  onChange: (value: string) => void;
  options: readonly (readonly [value: string, label: string])[];
}) {
  const name = useId();
  return (
    <fieldset>
      <legend className={hideLabel ? 'sr-only' : 'mb-2 text-sm font-medium'}>{label}</legend>
      <div className="flex flex-wrap gap-1 rounded-lg border border-input p-1">
        {options.map(([option, text]) => (
          <label
            key={option}
            className="relative flex h-7 flex-1 items-center justify-center rounded-md px-2 text-sm whitespace-nowrap text-muted-foreground hover:text-foreground has-checked:bg-foreground/10 has-checked:text-foreground has-focus-visible:ring-2 has-focus-visible:ring-ring"
          >
            <input
              type="radio"
              className="absolute inset-0 cursor-pointer opacity-0"
              name={name}
              value={option}
              checked={value === option}
              onChange={() => onChange(option)}
            />
            {text}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Narrows a list while somebody types. */
export function SearchInput({
  label,
  value,
  onChange,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  const id = useId();
  return (
    <LabelledField id={id} label={label} hideLabel className={className}>
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute inset-y-0 left-3 my-auto size-4 text-muted-foreground" />
        <Input
          id={id}
          type="search"
          className="pl-9"
          placeholder={`${label}…`}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
    </LabelledField>
  );
}

export function SelectField({
  node,
  label,
  hint,
  options,
}: NodeProps<string> & { options: Options }) {
  const binding = useField(node);
  const { control, value, write } = binding;
  return (
    <Choice
      {...frame(binding)}
      {...{ label, hint, options, value }}
      onChange={write}
      disabled={control.disabled}
      aria-invalid={control['aria-invalid']}
      aria-describedby={control['aria-describedby']}
      onBlur={control.onBlur}
    />
  );
}

export function CheckField({ node, label, hint }: NodeProps<boolean>) {
  const { control, value, write } = useField(node);
  return (
    <Field orientation="horizontal">
      <Checkbox
        id={control.id}
        checked={value}
        disabled={control.disabled}
        onCheckedChange={(next) => write(next)}
        onBlur={control.onBlur}
      />
      <FieldContent>
        <FieldLabel htmlFor={control.id} className="font-normal">
          {label}
        </FieldLabel>
        {hint && <FieldDescription>{hint}</FieldDescription>}
      </FieldContent>
    </Field>
  );
}

/** Several of a few options, each with a box to check. */
export function ChecksField({
  node,
  label,
  hint,
  options,
  inline,
}: NodeProps<readonly string[]> & {
  /** Side by side, for short names. */
  inline?: boolean;
  options: readonly (readonly [value: string, label: string])[];
}) {
  const { control, errorId, messages, value, write } = useField(node);
  return (
    <fieldset
      className={inline ? 'flex flex-wrap gap-x-4 gap-y-2' : 'flex flex-col gap-3'}
      aria-describedby={messages.length ? errorId : undefined}
      onBlur={control.onBlur}
    >
      <legend className="mb-3 text-sm font-medium">{label}</legend>
      {hint && <FieldDescription>{hint}</FieldDescription>}
      {options.map(([option, text]) => (
        <Field key={option} orientation="horizontal" className={inline ? 'w-auto' : undefined}>
          <Checkbox
            id={`${control.id}-${option}`}
            checked={value.includes(option)}
            disabled={control.disabled}
            onCheckedChange={(on) =>
              write(on ? [...value, option] : value.filter((one) => one !== option))
            }
          />
          <FieldLabel htmlFor={`${control.id}-${option}`} className="font-normal">
            {text}
          </FieldLabel>
        </Field>
      ))}
      {messages.length > 0 && <FieldError id={errorId}>{messages.join(' ')}</FieldError>}
    </fieldset>
  );
}
