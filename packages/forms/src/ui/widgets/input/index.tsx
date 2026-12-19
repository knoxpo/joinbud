import {
  type ChangeEvent,
  type CompositionEvent,
  type FocusEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { FileWidgetProps, InputWidgetProps } from '../../types.js';
import { currencyFormat, numberFormat } from './decimal.js';

type TextControl = HTMLInputElement | HTMLTextAreaElement;
type Codec<T> = NonNullable<InputWidgetProps<T>['format']> & { edit?(value: T): string };

interface Draft<T> {
  text: string;
  model: T;
  version?: number;
  issue?: string;
}

const identityFormat: Codec<string> = {
  display: (value) => value,
  parse: (value) => ({ status: 'valid', value }),
  applyOn: 'input',
};

function useInput<T>(props: InputWidgetProps<T>, codec: Codec<T>, issueMessage: string) {
  const { value, control, onValueChange, draftVersion, reportDraftIssue } = props;
  const readOnly = control['aria-readonly'];
  const editable = !readOnly && !control.disabled && !control.hidden;
  const composing = useRef<{ version?: number } | null>(null);
  const [draft, setDraft] = useState<Draft<T>>();
  const current =
    editable && draft?.version === draftVersion && Object.is(draft?.model, value)
      ? draft
      : undefined;

  useEffect(() => {
    if (draft?.issue && !current) {
      setDraft(undefined);
      reportDraftIssue?.();
    }
  }, [current, draft, reportDraftIssue]);

  function edit(text: string) {
    if (!editable) return;
    const result = codec.parse(text);
    if (result.status === 'valid') {
      setDraft(
        codec.applyOn === 'input'
          ? undefined
          : { text, model: result.value, version: draftVersion },
      );
      onValueChange(result.value);
      reportDraftIssue?.();
    } else {
      const issue = result.message ?? issueMessage;
      setDraft({ text, model: value, version: draftVersion, issue });
      reportDraftIssue?.(issue);
    }
  }

  return {
    ...control,
    readOnly,
    value: current?.text ?? codec.display(value),
    placeholder: props.placeholder,
    autoComplete: props.autoComplete,
    'data-joinbud-input': 'joinbud-input',
    onFocus(event: FocusEvent<TextControl>) {
      if (!editable || current || !codec.edit) return;
      const text = codec.edit(value);
      // Switch to the editable value before the browser places or selects the caret.
      if (event.currentTarget.value !== text) {
        event.currentTarget.value = text;
        event.currentTarget.select();
      }
      setDraft({ text, model: value, version: draftVersion });
    },
    onChange(event: ChangeEvent<TextControl>) {
      if (!editable) return;
      if (composing.current && composing.current.version === draftVersion) {
        setDraft({ text: event.currentTarget.value, model: value, version: draftVersion });
      } else {
        edit(event.currentTarget.value);
      }
    },
    onCompositionStart() {
      if (editable) composing.current = { version: draftVersion };
    },
    onCompositionEnd(event: CompositionEvent<TextControl>) {
      const composition = composing.current;
      composing.current = null;
      if (composition && composition.version === draftVersion) edit(event.currentTarget.value);
    },
    onBlur() {
      if (!current?.issue) setDraft(undefined);
      control.onBlur();
    },
  };
}

export function TextWidget(props: InputWidgetProps<string>) {
  const control = useInput(props, props.format ?? identityFormat, 'Enter valid text.');
  return (
    <input
      {...control}
      className={props.className}
      data-joinbud-widget="text"
      type={props.inputType ?? 'text'}
    />
  );
}

export function TextareaWidget(props: InputWidgetProps<string>) {
  const control = useInput(props, props.format ?? identityFormat, 'Enter valid text.');
  return (
    <textarea
      {...control}
      className={props.className}
      data-joinbud-widget="textarea"
      rows={props.rows}
    />
  );
}

export function TelWidget(props: InputWidgetProps<string>) {
  const control = useInput(
    props,
    props.format ?? identityFormat,
    'Enter a valid telephone number.',
  );
  return (
    <input
      {...control}
      className={props.className}
      data-joinbud-widget="tel"
      type="tel"
      inputMode="tel"
    />
  );
}

export function FileWidget({
  control,
  value,
  onValueChange,
  className,
  accept,
  multiple,
}: FileWidgetProps) {
  const chooser = useRef<HTMLInputElement>(null);
  const readOnly = control['aria-readonly'];
  const locked = control.disabled || readOnly || control.hidden;
  const statusId = `${control.id}-files-status`;
  const descriptions = [control['aria-describedby'], statusId].filter(Boolean).join(' ');
  const occurrences = new Map<string, number>();

  return (
    <div
      className={className}
      data-joinbud-input="joinbud-input"
      data-joinbud-widget="file"
      hidden={control.hidden}
    >
      <input
        {...control}
        ref={chooser}
        data-joinbud-file-chooser
        type="file"
        accept={accept}
        multiple={multiple}
        aria-describedby={descriptions}
        onClick={(event) => {
          if (locked) event.preventDefault();
        }}
        onKeyDown={(event) => {
          if (locked && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
        }}
        onDrop={(event) => {
          if (locked) event.preventDefault();
        }}
        onChange={(event) => {
          const input = event.currentTarget;
          const files = Array.from(input.files ?? []);
          // The model owns the selection. Clearing the chooser also lets it pick the same file again.
          input.value = '';
          if (!locked) onValueChange(files);
        }}
      />
      <span id={statusId} data-joinbud-file-status role="status">
        {value.length
          ? `${value.length} ${value.length === 1 ? 'file' : 'files'} selected`
          : 'No files selected'}
      </span>
      {value.length > 0 && (
        <ul data-joinbud-file-list aria-label="Selected files">
          {value.map((file, index) => {
            const identity = `${file.name}:${file.lastModified}:${file.size}:${file.type}`;
            const occurrence = occurrences.get(identity) ?? 0;
            occurrences.set(identity, occurrence + 1);
            return (
              <li key={`${identity}:${occurrence}`}>
                <span>{file.name}</span>
                <button
                  data-joinbud-file-remove
                  type="button"
                  aria-label={`Remove ${file.name}`}
                  disabled={locked}
                  onClick={() => {
                    if (locked) return;
                    onValueChange(value.filter((_, selected) => selected !== index));
                    chooser.current?.focus();
                  }}
                >
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function NumberWidget(props: InputWidgetProps<number | null>) {
  const { locale, useGrouping, minimumFractionDigits, maximumFractionDigits } = props;
  const nativeFormat = useMemo(
    () => numberFormat({ locale, useGrouping, minimumFractionDigits, maximumFractionDigits }),
    [locale, useGrouping, minimumFractionDigits, maximumFractionDigits],
  );
  const control = useInput(props, props.format ?? nativeFormat, 'Enter a valid number.');
  return (
    <input
      {...control}
      className={props.className}
      data-joinbud-widget="number"
      type="text"
      inputMode="decimal"
    />
  );
}

export function CurrencyWidget(props: InputWidgetProps<string | null>) {
  const {
    locale,
    currency = 'USD',
    useGrouping,
    minimumFractionDigits,
    maximumFractionDigits,
  } = props;
  const nativeFormat = useMemo(
    () =>
      currencyFormat({
        locale,
        currency,
        useGrouping,
        minimumFractionDigits,
        maximumFractionDigits,
      }),
    [locale, currency, useGrouping, minimumFractionDigits, maximumFractionDigits],
  );
  const control = useInput(props, props.format ?? nativeFormat, 'Enter a valid currency amount.');
  return (
    <input
      {...control}
      className={props.className}
      data-joinbud-widget="currency"
      type="text"
      inputMode="decimal"
    />
  );
}

function BooleanWidget(props: InputWidgetProps<boolean> & { role?: 'switch' }) {
  const { control, value, onValueChange, className, role } = props;
  return (
    <input
      {...control}
      className={className}
      data-joinbud-input="joinbud-input"
      data-joinbud-widget={role ?? 'checkbox'}
      type="checkbox"
      role={role}
      checked={value}
      onClick={(event) => {
        if (control['aria-readonly']) event.preventDefault();
      }}
      onChange={(event) => {
        if (!control.disabled && !control['aria-readonly'])
          onValueChange(event.currentTarget.checked);
      }}
    />
  );
}

export function CheckboxWidget(props: InputWidgetProps<boolean>) {
  return <BooleanWidget {...props} />;
}

export function SwitchWidget(props: InputWidgetProps<boolean>) {
  return <BooleanWidget {...props} role="switch" />;
}
