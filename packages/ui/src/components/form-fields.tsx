// Labelled inputs. The ones that take a `node` are bound to a form of @joinbud/forms.
import type { FormNode } from '@joinbud/forms';
import { type FieldBinding, useField, useTextInput } from '@joinbud/forms/react';
import { type ComponentProps, type ReactNode, type TextareaHTMLAttributes, useId } from 'react';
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
  type?: 'text' | 'password' | 'datetime-local' | 'date';
  autoComplete?: string;
  inputMode?: 'decimal';
}) {
  const binding = useField(node);
  const input = useTextInput(binding);
  return (
    <LabelledField {...frame(binding)} label={label} hint={hint}>
      <Input
        spellCheck={false}
        {...input}
        {...rest}
        type={type}
        {...(type === 'datetime-local' ? { step: 1 } : {})}
      />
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
        <SelectTrigger id={id} className="w-full data-placeholder:text-foreground" {...trigger}>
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
