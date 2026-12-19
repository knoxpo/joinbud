import type { ComponentType, InputHTMLAttributes } from 'react';
import type { ChoiceEntry, ChoiceOption, DateFormat, FieldFormat, MatrixSource } from '../index.js';
import type { FieldAttributes } from '../react.js';

export type {
  ChoiceEntry,
  ChoiceOption,
  ChoiceSource,
  DateFormat,
  FieldFormat,
  FormatResult,
  MatrixAxes,
  MatrixSource,
} from '../index.js';
export type { FieldAttributes } from '../react.js';

/** Controlled value contract for a widget.
 * @typeParam T - Editable value. */
export interface ValueWidgetProps<T> {
  /** Current model value. */
  value: T;
  /** Write a user edit.
   * @param value - Complete next value. */
  onValueChange(value: T): void;
  /** Attributes to forward to the focusable control. */
  control: FieldAttributes & {
    /** Explicit accessible name. */
    'aria-label'?: string;
    /** ID of the shared label. */
    'aria-labelledby'?: string;
  };
  /** Additional CSS classes for the widget. */
  className?: string;
}

/** Options for a native or formatted input renderer.
 * @typeParam T - Editable value. */
export interface InputWidgetProps<T> extends ValueWidgetProps<T> {
  /** Empty-value prompt. */
  placeholder?: string;
  /** Visible textarea rows. */
  rows?: number;
  /** Native text input variant. */
  inputType?: string;
  /** Native autocomplete hint. */
  autoComplete?: string;
  /** Format for date display and typing. Defaults to YYYY-MM-DD. */
  dateFormat?: DateFormat;
  /** Earliest accepted date, in YYYY-MM-DD form. */
  min?: string;
  /** Latest accepted date, in YYYY-MM-DD form. */
  max?: string;
  /** Locale used for display and editing. */
  locale?: string;
  /** Currency code for currency input. */
  currency?: string;
  /** Whether to use digit grouping. */
  useGrouping?: boolean;
  /** Minimum displayed fraction digits. */
  minimumFractionDigits?: number;
  /** Maximum displayed fraction digits. */
  maximumFractionDigits?: number;
  /** Optional app-supplied display and parse functions. */
  format?: FieldFormat<T>;
  /** Report an uncommitted input error to the form's validation pipeline.
   * @param message - Blocking error or undefined to clear it. */
  reportDraftIssue?(message?: string): void;
  /** Changes on model reset or external replacement, even when the value is equal. */
  draftVersion?: number;
}

/** Props supplied to a file chooser renderer. */
export interface FileWidgetProps extends ValueWidgetProps<File[]> {
  /** Native file type hint. */
  accept?: string;
  /** Whether to offer selection of more than one file. */
  multiple?: boolean;
}

/** Where a choice component is rendered. */
export type ChoicePlacement = 'list' | 'trigger' | 'chip';

/** Props received by a component in a choice slot.
 * @typeParam TData - App-owned display data. */
export interface ChoiceSlotProps<TData = unknown> {
  /** Choice whose content is being rendered. */
  option: ChoiceOption<TData>;
  /** List row, selected trigger, or selected chip. */
  placement: ChoicePlacement;
}

/** React components placed around an option's label.
 * @typeParam TData - App-owned display data. */
export interface ChoiceSlots<TData = unknown> {
  /** Component before the label. */
  prefix?: ComponentType<ChoiceSlotProps<TData>>;
  /** Component after the label. */
  suffix?: ComponentType<ChoiceSlotProps<TData>>;
}

/** Status of an option list or saved-selection request. */
export interface ChoiceRequest {
  /** Current request state. */
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** Displayable message when a request fails. */
  message?: string;
  /** Retry the failed request. */
  retry?(): void;
}

/** Search box state controlled by the field. */
export interface ChoiceSearch {
  /** Current typed query. */
  query: string;
  /** Change the search query.
   * @param query - New query text. */
  setQuery(query: string): void;
  /** Accessible name of the search box. Defaults to Search choices. */
  label?: string;
  /** Keyboard layout hint for the search box. */
  inputMode?: InputHTMLAttributes<HTMLInputElement>['inputMode'];
  /** Use Enter to select an enabled flat result whose value or label exactly matches the query. */
  selectOnEnter?: boolean;
  /** Clear the previous query when opening the list. */
  resetOnOpen?: boolean;
}

interface ChoiceWidgetProps<T, TData> extends ValueWidgetProps<T> {
  /** Available entries in their current order. */
  options: readonly ChoiceEntry<TData>[];
  /** Optional app-provided choice components. */
  optionSlots?: ChoiceSlots<TData>;
  /** State of the options request. */
  resultsRequest: ChoiceRequest;
}

/** Props supplied to a registered single-select renderer.
 * @typeParam TData - App-owned display data. */
export interface SelectWidgetProps<TData = unknown> extends ChoiceWidgetProps<string, TData> {
  /** Choice representing the selected value. */
  selectedOption?: ChoiceOption<TData>;
  /** Empty-value prompt. */
  placeholder?: string;
  /** Present as a native dropdown or a rich selector. */
  layout: 'native' | 'rich';
  /** Enable nested choice navigation. */
  tree: boolean;
  /** Present when the control supports searching. */
  search?: ChoiceSearch;
  /** State of the saved-selection lookup. */
  selectedRequest: ChoiceRequest;
}

/** Props supplied to a registered multiple-select renderer.
 * @typeParam TData - App-owned display data. */
export interface MultiSelectWidgetProps<TData = unknown>
  extends ChoiceWidgetProps<string[], TData> {
  /** Records for selected values, in selection order. */
  selectedOptions: readonly ChoiceOption<TData>[];
  /** Empty-value prompt. */
  placeholder?: string;
  /** Enable nested choice navigation. */
  tree: boolean;
  /** Present when the control supports searching. */
  search?: ChoiceSearch;
  /** State of the saved-selection lookup. */
  selectedRequest: ChoiceRequest;
  /** Layout for selected chips. */
  chips?:
    | {
        /** Wrap up to a fixed number of rows. */
        mode: 'capped';
        /** Number of chip rows before overflow. */
        maxRows: number;
      }
    | {
        /** Wrap all chips. */
        mode: 'wrap';
      };
}

/** Props supplied to a registered radio group.
 * @typeParam TData - App-owned display data. */
export type RadioWidgetProps<TData = unknown> = ChoiceWidgetProps<string, TData>;

/** Sparse row selections for a single or multiple-choice matrix. */
export type MatrixValue = Record<string, string> | Record<string, string[]>;

/** Props supplied to a registered matrix renderer. */
export interface MatrixWidgetProps extends ValueWidgetProps<MatrixValue> {
  /** Static or asynchronous row and column data. */
  axes: MatrixSource;
  /** Number of columns a row may select. */
  selection?: 'single' | 'multiple';
}

/** Props supplied to an app-owned atomic widget.
 * @typeParam T - Editable value. */
export interface CustomWidgetProps<T = unknown> extends ValueWidgetProps<T> {
  /** Portable settings declared for this widget. */
  settings?: unknown;
}

/** A replacement component for each built-in widget kind. */
export interface FormWidgets {
  /** Single-line text renderer. */
  text: ComponentType<InputWidgetProps<string>>;
  /** Plain multiline text renderer. */
  textarea: ComponentType<InputWidgetProps<string>>;
  /** Telephone renderer. */
  tel: ComponentType<InputWidgetProps<string>>;
  /** Native date picker renderer. */
  date: ComponentType<InputWidgetProps<string>>;
  /** File chooser renderer. */
  file: ComponentType<FileWidgetProps>;
  /** Markdown authoring renderer. */
  richText: ComponentType<InputWidgetProps<string>>;
  /** Nullable number renderer. */
  number: ComponentType<InputWidgetProps<number | null>>;
  /** Exact decimal amount renderer. */
  currency: ComponentType<InputWidgetProps<string | null>>;
  /** Checkbox renderer. */
  checkbox: ComponentType<InputWidgetProps<boolean>>;
  /** Switch renderer. */
  switch: ComponentType<InputWidgetProps<boolean>>;
  /** Single-select renderer. */
  select: ComponentType<SelectWidgetProps>;
  /** Multiple-select renderer. */
  multiSelect: ComponentType<MultiSelectWidgetProps>;
  /** Radio group renderer. */
  radio: ComponentType<RadioWidgetProps>;
  /** Matrix renderer. */
  matrix: ComponentType<MatrixWidgetProps>;
}

/** A widget registered under a portable variant name. */
export type WidgetVariant =
  | { [K in keyof FormWidgets]: { kind: K; widget: FormWidgets[K] } }[keyof FormWidgets]
  | { kind: 'custom'; widget: ComponentType<CustomWidgetProps<never>> };

/** Configuration of one project's renderers. */
export interface FormUIOptions {
  /** Default replacements by widget kind. */
  widgets?: Partial<FormWidgets>;
  /** Named replacements for fields that opt into a variant. */
  variants?: Readonly<Record<string, WidgetVariant>>;
}
