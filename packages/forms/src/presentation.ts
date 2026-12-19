type MaybePromise<T> = T | Promise<T>;

/** A selectable value and its renderer-independent presentation.
 * @typeParam TData - Additional app data available to a renderer.
 * @typeParam TValue - String IDs accepted by the field. */
export interface ChoiceOption<TData = unknown, TValue extends string = string> {
  /** Stable ID written to the form. */
  readonly value: TValue;
  /** Accessible text shown for this option. */
  readonly label: string;
  /** Supplemental text for rich option layouts. */
  readonly subtitle?: string;
  /** Whether this option can be selected. */
  readonly disabled?: boolean;
  /** App data available to choice renderers and slots. */
  readonly data?: TData;
  /** Descendants of a selectable parent. */
  readonly children?: readonly ChoiceEntry<TData, TValue>[];
}

/** A choice tree entry, including groups that expand without writing a value.
 * @typeParam TData - Additional app data available to a renderer.
 * @typeParam TValue - String IDs accepted by the field. */
export type ChoiceEntry<TData = unknown, TValue extends string = string> =
  | ChoiceOption<TData, TValue>
  | {
      readonly id: string;
      readonly value?: never;
      readonly label: string;
      readonly disabled?: boolean;
      readonly children: readonly ChoiceEntry<TData, TValue>[];
    };

/** Loads choices and resolves selected IDs independently of the current list.
 * @typeParam TData - Additional app data returned with each option.
 * @typeParam TValue - String IDs accepted by the field. */
export interface ChoiceProvider<TData = unknown, TValue extends string = string> {
  /** Load choices for a query.
   * @param request - Search text and a signal for cancelling superseded requests. */
  load(request: {
    query: string;
    signal: AbortSignal;
  }): MaybePromise<readonly ChoiceEntry<TData, TValue>[]>;
  /** Look up choice records for selected IDs absent from the current results.
   * @param ids - Saved IDs to resolve together.
   * @param request - Signal for cancelling the request. */
  resolveSelected?(
    ids: readonly TValue[],
    request: { signal: AbortSignal },
  ): MaybePromise<readonly ChoiceOption<TData, TValue>[]>;
}

/** Static choices or a provider owned by the app.
 * @typeParam TData - Additional app data returned with each option.
 * @typeParam TValue - String IDs accepted by the field. */
export type ChoiceSource<TData = unknown, TValue extends string = string> =
  | readonly ChoiceEntry<TData, TValue>[]
  | ChoiceProvider<TData, TValue>
  | ChoiceProvider<TData, TValue>['load'];

/** Both axes are supplied together so a refresh presents a consistent grid. */
export interface MatrixAxes {
  /** Labels for the rows that accept answers. */
  readonly rows: readonly ChoiceOption[];
  /** Available answers for each row. */
  readonly columns: readonly ChoiceOption[];
}

/** Static matrix axes or a source that resolves them together. */
export type MatrixSource =
  | MatrixAxes
  | { load(request: { signal: AbortSignal }): MaybePromise<MatrixAxes> }
  | ((request: { signal: AbortSignal }) => MaybePromise<MatrixAxes>);

/** Stored selections by row ID. Unanswered rows are omitted. */
export type MatrixValue = Record<string, string> | Record<string, string[]>;

/** A parser commits a typed value or leaves the draft editable with an issue.
 * @typeParam T - Committed editable value. */
export type FormatResult<T> =
  | { readonly status: 'valid'; readonly value: T }
  | { readonly status: 'incomplete' | 'invalid'; readonly message?: string };

/** Renderer-independent display and editing rules for a formatted value.
 * @typeParam T - Committed editable value. */
export interface FieldFormat<T> {
  /** Compute the display text for a committed value.
   * @param value - Current committed value. */
  display(value: T): string;
  /** Interpret editable text without changing the form model.
   * @param draft - Input text from the editor. */
  parse(draft: string): FormatResult<T>;
  /** When to apply formatting to partially edited text. */
  readonly applyOn?: 'blur' | 'input';
}

interface SharedUI {
  readonly label?: string;
  readonly description?: string;
  readonly variant?: string;
}

type StringUI =
  | (SharedUI & {
      readonly kind: 'text' | 'tel';
      readonly placeholder?: string;
      readonly autoComplete?: string;
      readonly format?: FieldFormat<string>;
    })
  | (SharedUI & {
      readonly kind?: 'textarea';
      readonly placeholder?: string;
      readonly rows?: number;
    })
  | (SharedUI & { readonly kind: 'richText'; readonly placeholder?: string });

/** Numeric display and entry patterns for Date fields. Stored dates use YYYY-MM-DD. */
export type DateFormat =
  | 'YYYY-MM-DD'
  | 'YYYY/MM/DD'
  | 'YYYY.MM.DD'
  | 'DD-MM-YYYY'
  | 'DD/MM/YYYY'
  | 'DD.MM.YYYY'
  | 'MM-DD-YYYY'
  | 'MM/DD/YYYY'
  | 'MM.DD.YYYY';

/** Styled calendar and text entry for an ISO date string or an empty string. */
interface DateUI extends SharedUI {
  readonly kind: 'date';
  /** Format for display and typing. Defaults to YYYY-MM-DD. */
  readonly dateFormat?: DateFormat;
  /** Earliest accepted date, in YYYY-MM-DD form. */
  readonly min?: string;
  /** Latest accepted date, in YYYY-MM-DD form. */
  readonly max?: string;
  /** Native autocomplete hint. */
  readonly autoComplete?: string;
}

/** Local attachment selection backed by actual File objects. */
interface FileUI extends SharedUI {
  readonly kind: 'file';
  /** Comma-separated MIME types or file extensions offered by the native chooser. */
  readonly accept?: string;
  /** Allow the chooser to select multiple files in one selection. */
  readonly multiple?: boolean;
}

interface NumericUI<T> extends SharedUI {
  readonly placeholder?: string;
  readonly locale?: string;
  readonly grouping?: boolean;
  readonly minimumFractionDigits?: number;
  readonly maximumFractionDigits?: number;
  readonly format?: FieldFormat<T>;
}

type NumberUI = NumericUI<number | null> & { readonly kind: 'number' };
type CurrencyUI = NumericUI<string | null> & {
  readonly kind: 'currency';
  readonly currency: string;
};
type BooleanUI = SharedUI & { readonly kind: 'checkbox' | 'switch' };

interface ChoiceUI<TData, TValue extends string> extends SharedUI {
  readonly options: ChoiceSource<TData, TValue>;
  readonly optionLayout?: 'native' | 'rich';
  readonly placeholder?: string;
}

type RadioUI<TData, TValue extends string> = ChoiceUI<TData, TValue> & { readonly kind: 'radio' };

type SelectSettings<TData, TValue extends string> = Omit<ChoiceUI<TData, TValue>, 'options'> & {
  readonly tree?: boolean;
} & (
    | { readonly vlookup?: false; readonly options: ChoiceSource<TData, TValue> }
    | {
        readonly vlookup: true;
        readonly options:
          | readonly ChoiceEntry<TData, TValue>[]
          | (ChoiceProvider<TData, TValue> &
              Required<Pick<ChoiceProvider<TData, TValue>, 'resolveSelected'>>);
      }
  );

type SelectUI<TData, TValue extends string> = SelectSettings<TData, TValue> & {
  readonly kind: 'select';
};
type MultiSelectUI<TData, TValue extends string> = SelectSettings<TData, TValue> & {
  readonly kind: 'multiSelect';
  readonly chips?: { readonly mode: 'capped' | 'wrap'; readonly maxRows?: number };
};

type MatrixSingleUI = SharedUI & {
  readonly kind: 'matrix';
  readonly selection?: 'single';
  readonly axes: MatrixSource;
};
type MatrixMultipleUI = SharedUI & {
  readonly kind: 'matrix';
  readonly selection: 'multiple';
  readonly axes: MatrixSource;
};
type CustomUI = SharedUI & {
  readonly kind: 'custom';
  readonly variant: string;
  readonly settings?: unknown;
};

/** Portable UI metadata readable independently of the underlying model type.
 * @typeParam TData - App data attached to each choice. */
export type FieldUI<TData = unknown> =
  | StringUI
  | DateUI
  | FileUI
  | NumberUI
  | CurrencyUI
  | BooleanUI
  | RadioUI<TData, string>
  | SelectUI<TData, string>
  | MultiSelectUI<TData, string>
  | MatrixSingleUI
  | MatrixMultipleUI
  | CustomUI;

/** Widget kind understood by the portable descriptor. */
export type FieldKind = NonNullable<FieldUI['kind']>;

type Exact<T, U, Result> = [T] extends [U] ? ([U] extends [T] ? Result : never) : never;

/** Metadata whose widget can write values accepted by the field's editable type.
 * @typeParam T - Editable field value.
 * @typeParam TData - App data attached to each choice. */
export type FieldUIFor<T, TData = unknown> =
  | Exact<T, string, StringUI | DateUI>
  | Exact<T, File[], FileUI>
  | Exact<T, number | null, NumberUI>
  | Exact<T, string | null, CurrencyUI>
  | Exact<T, boolean, BooleanUI>
  | ([T] extends [string] ? RadioUI<TData, T & string> | SelectUI<TData, T & string> : never)
  | ([T] extends [(infer Item extends string)[]]
      ? Exact<T, Item[], MultiSelectUI<TData, Item>>
      : never)
  | Exact<T, Record<string, string>, MatrixSingleUI>
  | Exact<T, Record<string, string[]>, MatrixMultipleUI>
  | CustomUI;

/** Copy configuration containers while retaining app-owned data and callable members. */
export function freezeFieldUI<TData>(ui: FieldUI<TData>): FieldUI<TData> {
  switch (ui.kind) {
    case 'select':
    case 'multiSelect':
    case 'radio': {
      const { options } = ui;
      const entries = (items: readonly ChoiceEntry<TData>[]): readonly ChoiceEntry<TData>[] =>
        Object.freeze(
          items.map((item) =>
            Object.freeze({
              ...item,
              ...(item.children ? { children: entries(item.children) } : {}),
            }),
          ),
        );
      const copied =
        typeof options === 'function'
          ? options
          : 'load' in options
            ? Object.freeze({
                load: options.load.bind(options),
                resolveSelected: options.resolveSelected?.bind(options),
              })
            : entries(options);
      return Object.freeze({
        ...ui,
        options: copied,
        ...(ui.kind === 'multiSelect' && ui.chips ? { chips: Object.freeze({ ...ui.chips }) } : {}),
      }) as FieldUI<TData>;
    }
    case 'matrix': {
      const { axes } = ui;
      if (typeof axes === 'function') return Object.freeze({ ...ui });
      const copied =
        'load' in axes
          ? Object.freeze({ load: axes.load.bind(axes) })
          : Object.freeze({
              rows: Object.freeze(axes.rows.map((row) => Object.freeze({ ...row }))),
              columns: Object.freeze(axes.columns.map((column) => Object.freeze({ ...column }))),
            });
      return Object.freeze({ ...ui, axes: copied });
    }
    default:
      if ('format' in ui && ui.format) {
        const { format } = ui;
        return Object.freeze({
          ...ui,
          format: Object.freeze({
            display: format.display.bind(format),
            parse: format.parse.bind(format),
            applyOn: format.applyOn,
          }),
        }) as FieldUI<TData>;
      }
      return Object.freeze({ ...ui });
  }
}
