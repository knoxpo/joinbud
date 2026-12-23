// Inputs that know values: one text with suggestions, and several texts as tags. Both take
// values nobody knew before.
import { Autocomplete } from '@base-ui/react/autocomplete';
import type { FormNode } from '@joinbud/forms';
import { useField } from '@joinbud/forms/react';
import { type ComponentProps, type ReactNode, useId, useRef, useState } from 'react';
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  comboboxItem,
} from './combobox.tsx';
import { LabelledField } from './form-fields.tsx';
import { Input } from './input.tsx';

interface Common {
  readonly id?: string;
  readonly label: string;
  readonly hint?: ReactNode;
  readonly error?: string | undefined;
  readonly errorId?: string;
  /** Name in the data of a native form. */
  readonly name?: string;
  /** Values that are known already. */
  readonly known?: readonly string[] | undefined;
  readonly disabled?: boolean | undefined;
}
type Control = Pick<ComponentProps<'input'>, 'aria-describedby' | 'aria-invalid' | 'onBlur'>;

/** A text with suggestions while somebody types. */
export function Suggest({
  id: given,
  label,
  hint,
  error,
  errorId,
  name,
  known = [],
  disabled,
  value,
  defaultValue = '',
  onChange,
  inputMode,
  ...input
}: Common &
  Control & {
    value?: string;
    defaultValue?: string;
    inputMode?: 'decimal' | undefined;
    onChange?: (value: string) => void;
  }) {
  const id = useId();
  const [own, setOwn] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const text = value ?? own;
  const typed = text.trim().toLowerCase();
  // An open list hides the page from screen readers, so one with nothing new stays closed.
  const some = known.some((one) => one !== text && one.toLowerCase().includes(typed));
  return (
    <LabelledField {...{ id: given ?? id, label, hint, error, errorId }}>
      <Autocomplete.Root
        items={known}
        name={name}
        disabled={disabled}
        openOnInputClick
        open={open && some}
        onOpenChange={setOpen}
        value={text}
        onValueChange={(next, details) => {
          // Escape closes the list or the panel around it, and keeps the text.
          if (details.reason === 'escape-key') return details.allowPropagation();
          setOwn(next);
          onChange?.(next);
        }}
      >
        <Autocomplete.Input
          id={given ?? id}
          spellCheck={false}
          autoComplete="off"
          inputMode={inputMode}
          {...input}
          render={<Input />}
        />
        <ComboboxContent>
          <ComboboxList>
            {(item: string) => (
              <Autocomplete.Item key={item} value={item} className={comboboxItem}>
                {item}
              </Autocomplete.Item>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Autocomplete.Root>
    </LabelledField>
  );
}

/** Several texts. Enter, a comma or leaving the input adds what was typed. */
export function Tags({
  id: given,
  label,
  hint,
  error,
  errorId,
  name,
  known = [],
  disabled,
  value,
  defaultValue = [],
  onChange,
  onBlur,
  ...input
}: Common &
  Control & {
    value?: readonly string[];
    defaultValue?: readonly string[];
    onChange?: (value: readonly string[]) => void;
  }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [own, setOwn] = useState(defaultValue);
  const [text, setText] = useState('');
  const tags = value ?? own;
  const write = (next: readonly string[]) => {
    setOwn(next);
    onChange?.(next);
  };
  const add = (...typed: string[]) => {
    const next = new Set([...tags, ...typed.map((one) => one.trim()).filter(Boolean)]);
    if (next.size > tags.length) write([...next]);
  };
  return (
    <LabelledField {...{ id: given ?? id, label, hint, error, errorId }}>
      <Combobox
        multiple
        items={[...new Set([...known, ...tags])]}
        name={name}
        disabled={disabled}
        value={[...tags]}
        onValueChange={(next, details) => {
          if (details.reason === 'escape-key') return details.allowPropagation();
          setText('');
          write(next);
        }}
        inputValue={text}
        onInputValueChange={(next, { reason }) => {
          if (reason !== 'input-change') return;
          const parts = next.split(',');
          setText(parts.pop()?.trimStart() ?? '');
          if (parts.length) add(...parts);
        }}
      >
        <ComboboxChips ref={box}>
          {tags.map((tag) => (
            <ComboboxChip key={tag} removeLabel={`Remove ${tag}`}>
              {tag}
            </ComboboxChip>
          ))}
          <ComboboxChipsInput
            id={given ?? id}
            spellCheck={false}
            autoComplete="off"
            placeholder={tags.length ? undefined : 'Add a value'}
            {...input}
            onKeyDown={(event) => {
              const chosen = event.currentTarget.getAttribute('aria-activedescendant');
              if (event.key !== 'Enter' || event.nativeEvent.isComposing || chosen || !text.trim())
                return;
              event.preventDefault();
              event.preventBaseUIHandler();
              add(text);
              setText('');
            }}
            onBlur={(event) => {
              add(text);
              setText('');
              onBlur?.(event);
            }}
          />
        </ComboboxChips>
        <ComboboxContent anchor={box}>
          <ComboboxEmpty>Enter or a comma adds it.</ComboboxEmpty>
          <ComboboxList>
            {(item: string) => (
              <ComboboxItem key={item} value={item}>
                {item}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </LabelledField>
  );
}

/** {@link Suggest}, bound to a form node. */
export function SuggestField({
  node,
  ...rest
}: Pick<ComponentProps<typeof Suggest>, 'label' | 'hint' | 'known' | 'inputMode'> & {
  node: FormNode<string>;
}) {
  const { control, errorId, messages, value, write } = useField(node);
  return (
    <Suggest
      {...rest}
      {...{ errorId, value }}
      id={control.id}
      error={messages.join(' ') || undefined}
      onChange={write}
      disabled={control.disabled}
      aria-invalid={control['aria-invalid']}
      aria-describedby={control['aria-describedby']}
      onBlur={control.onBlur}
    />
  );
}

/** {@link Tags}, bound to a form node. */
export function TagsField({
  node,
  ...rest
}: Pick<ComponentProps<typeof Tags>, 'label' | 'hint' | 'known'> & {
  node: FormNode<readonly string[]>;
}) {
  const { control, errorId, messages, value, write } = useField(node);
  return (
    <Tags
      {...rest}
      {...{ errorId, value }}
      id={control.id}
      error={messages.join(' ') || undefined}
      onChange={write}
      disabled={control.disabled}
      aria-invalid={control['aria-invalid']}
      aria-describedby={control['aria-describedby']}
      onBlur={control.onBlur}
    />
  );
}
