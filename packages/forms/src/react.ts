import { useSignalValue } from '@joinbud/react';
import type { ReadonlySignal } from '@joinbud/signals';
import {
  type ChangeEvent,
  type CompositionEvent,
  type InputHTMLAttributes,
  type SelectHTMLAttributes,
  type SubmitEventHandler,
  useCallback,
  useId,
  useRef,
  useState,
} from 'react';
import type { FieldDraft, FormActions, FormNode, ValidationResult } from './contracts.js';
import { registerDraft as attachDraft } from './drafts.js';
import type { FieldUI } from './presentation.js';
import { BINDING, type FieldState, NODE, type State } from './tree.js';

export type { FieldDraft } from './contracts.js';

/** Accessible identity shared by a native control, its label and its error message. */
export interface FieldAttributes {
  /** Stable DOM ID to use in the label's htmlFor. */
  id: string;
  /** Logical identity for locating a mounted field during invalid submission. */
  'data-joinbud-field': string;
  /** Hide the rendered control while retaining its logical form value. */
  hidden: boolean;
  /** Prevent user input and native form participation. */
  disabled: boolean;
  /** Preserve readable and focusable values in readonly mode. */
  'aria-readonly': boolean;
  /** Reflects the current blocking validation state. */
  'aria-invalid': boolean;
  /** Points to the error description when the field has issues. */
  'aria-describedby'?: string;
  /** Records a user visit on blur. */
  onBlur(): void;
}

/**
 * Bridges an explicitly owned form node to a React control.
 * @typeParam T - Editable node value.
 * @typeParam TData - App data attached to field choices.
 */
export interface FieldBinding<T, TData = unknown> {
  /** Snapshot re-read by React when this particular node changes. */
  value: T;
  /** Presentation metadata supplied by the live node. */
  readonly ui?: FieldUI<TData>;
  /** Props common to text, select and other accessible controls. */
  control: FieldAttributes;
  /** ID to place on the message element referenced by the control. */
  errorId: string;
  /** Messages attached to this logical field, in validation order. */
  messages: readonly string[];
  /** Attach an editor whose transient draft can block model submission.
   * @param onReset - Clears local editor input after a model reset or replacement. */
  registerDraft?(onReset: () => void): FieldDraft;
  /**
   * Applies a user-origin edit when the node remains live and editable.
   * @param value - New editable input value.
   */
  write(value: T): void;
}

/**
 * Subscribe a React control to a form node without taking ownership of its logical lifetime.
 * @typeParam T - Value edited by the custom control.
 * @typeParam TData - App data attached to field choices.
 * @param node - Live field to bind.
 * @returns Accessible props, messages and a guarded write operation.
 */
export function useField<T, TData = unknown>(node: FormNode<T, TData>): FieldBinding<T, TData> {
  const id = useId();
  const internal = node as unknown as {
    [BINDING]: ReadonlySignal<FieldState>;
    [NODE]: State;
  };
  // One subscription per control: the node publishes everything rendered here as one snapshot.
  const state = useSignalValue(internal[BINDING]);
  const registerDraft = useCallback(
    (onReset: () => void) => attachDraft(internal[NODE], onReset),
    [internal],
  );
  const value = state.value as T;
  const { disabled, readonly, hidden, issues, invalid } = state;
  const errorId = `${id}-errors`;
  return {
    value,
    ui: node.ui,
    errorId,
    messages: issues.map((issue) => issue.message),
    registerDraft,
    control: {
      id,
      'data-joinbud-field': node.id,
      disabled,
      hidden,
      'aria-readonly': readonly,
      'aria-invalid': invalid,
      'aria-describedby': issues.length ? errorId : undefined,
      onBlur: () => {
        if (!node.isDisposed()) node.markTouched();
      },
    },
    write(next) {
      if (!node.isDisposed() && !node.disabled.peek() && !node.readonly.peek())
        node.setValue(next, { source: 'user' });
    },
  };
}

/**
 * Bind a string field to a text, date or password input with composition-aware user edits.
 * @param field - Binding returned by useField for a string node.
 * @returns Props for a native input. Content during IME composition stays local until completion.
 */
export function useTextInput(field: FieldBinding<string>): InputHTMLAttributes<HTMLInputElement> {
  const composing = useRef(false);
  const [draft, setDraft] = useState<string | null>(null);
  return {
    ...field.control,
    value: draft ?? field.value,
    readOnly: field.control['aria-readonly'],
    onCompositionStart: (event: CompositionEvent<HTMLInputElement>) => {
      composing.current = true;
      setDraft(event.currentTarget.value);
    },
    onCompositionEnd: (event: CompositionEvent<HTMLInputElement>) => {
      composing.current = false;
      setDraft(null);
      field.write(event.currentTarget.value);
    },
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      if (composing.current) setDraft(event.currentTarget.value);
      else field.write(event.currentTarget.value);
    },
  };
}

/**
 * Bind a nullable number while preserving incomplete display text during editing.
 * @param field - Numeric binding. Empty or incomplete input writes null.
 * @returns Text-input props with decimal keyboard and native validity feedback.
 */
export function useNumberInput(
  field: FieldBinding<number | null>,
): InputHTMLAttributes<HTMLInputElement> {
  const [draft, setDraft] = useState<{ id: string; model: number | null; text: string }>();
  const text =
    draft && draft.id === field.control.id && Object.is(draft.model, field.value)
      ? draft.text
      : String(field.value ?? '');
  return {
    ...field.control,
    type: 'text',
    inputMode: 'decimal',
    value: text,
    readOnly: field.control['aria-readonly'],
    onChange: (event) => {
      const raw = event.currentTarget.value;
      const valid =
        /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/.test(raw) && Number.isFinite(Number(raw));
      const model = valid ? Number(raw) : null;
      event.currentTarget.setCustomValidity(raw && !valid ? 'Enter a valid number.' : '');
      setDraft({ id: field.control.id, model, text: raw });
      field.write(model);
    },
    onBlur: (event) => {
      if (event.currentTarget.validity.valid) setDraft(undefined);
      field.control.onBlur();
    },
  };
}

/**
 * Bind a boolean value to a native checkbox.
 * @param field - Boolean field binding.
 * @returns Checkbox props retaining native keyboard operation.
 */
export function checkboxInput(field: FieldBinding<boolean>): InputHTMLAttributes<HTMLInputElement> {
  return {
    ...field.control,
    type: 'checkbox',
    checked: field.value,
    onChange: (e) => field.write(e.currentTarget.checked),
  };
}

/**
 * Bind one option in a string-valued radio group.
 * @param field - Shared field binding for the group.
 * @param option - Value selected by this option.
 * @returns Radio props with a unique label target and shared group name.
 */
export function radioInput(
  field: FieldBinding<string>,
  option: string,
): InputHTMLAttributes<HTMLInputElement> {
  return {
    ...field.control,
    id: `${field.control.id}-${encodeURIComponent(option)}`,
    type: 'radio',
    name: field.control.id,
    value: option,
    checked: field.value === option,
    onChange: (e) => {
      if (e.currentTarget.checked) field.write(option);
    },
  };
}

/**
 * Bind a single-selection native select.
 * @param field - String-valued selection.
 * @returns Props retaining the select's native input semantics.
 */
export function selectInput(field: FieldBinding<string>): SelectHTMLAttributes<HTMLSelectElement> {
  return {
    ...field.control,
    value: field.value,
    onChange: (e) => field.write(e.currentTarget.value),
  };
}

/**
 * Bind selected option values to an atomic array field.
 * @param field - Binding for the selected strings in DOM option order.
 * @returns Multi-select props.
 */
export function multiSelectInput(
  field: FieldBinding<string[]>,
): SelectHTMLAttributes<HTMLSelectElement> {
  return {
    ...field.control,
    multiple: true,
    value: field.value,
    onChange: (e) =>
      field.write(Array.from(e.currentTarget.selectedOptions, (option) => option.value)),
  };
}

/**
 * Capture browser file handles locally without setting the native input value.
 * @param field - Binding that owns the selected File objects.
 * @returns An uncontrolled file input's props.
 */
export function fileInput(field: FieldBinding<File[]>): InputHTMLAttributes<HTMLInputElement> {
  return {
    ...field.control,
    type: 'file',
    onClick: (event) => {
      if (field.control['aria-readonly']) event.preventDefault();
    },
    multiple: true,
    onChange: (e) => field.write(Array.from(e.currentTarget.files ?? [])),
  };
}

/**
 * Bind a native form submit to validation and focus the first mounted invalid field.
 * @typeParam O - Parsed submission value.
 * @param model - Form that owns validation, submission and baseline acceptance.
 * @param save - Application action invoked with the validated revision.
 * @param finish - Observes the outcome after focus and disclosure handling.
 * @returns A React submit handler for the containing form.
 */
export function handleSubmit<O>(
  model: FormActions<O>,
  save: (value: O) => unknown | Promise<unknown>,
  finish?: (result: ValidationResult<O>) => void,
): SubmitEventHandler<HTMLFormElement> {
  return async (event) => {
    event.preventDefault();
    const element = event.currentTarget;
    let result: ValidationResult<O>;
    try {
      result = await model.submit(save);
    } catch (error) {
      // React ignores the handler's promise, so a rejecting save would be unhandled.
      reportError(error);
      return;
    }
    if (result.status === 'invalid' || result.status === 'failed') {
      const failed = new Set(result.issues.map((issue) => issue.nodeId));
      for (const input of element.querySelectorAll<HTMLElement>('[data-joinbud-field]')) {
        if (
          !failed.has(input.dataset.joinbudField ?? '') ||
          input.matches(':disabled') ||
          input.closest('[hidden]')
        )
          continue;
        for (
          let parent = input.parentElement;
          parent && parent !== element;
          parent = parent.parentElement
        ) {
          if (parent instanceof HTMLDetailsElement) parent.open = true;
        }
        input.focus();
        break;
      }
    }
    finish?.(result);
  };
}
