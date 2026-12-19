import { type JSXElementConstructor, useEffect, useId, useRef, useState } from 'react';
import type { FieldUI, FieldUIFor, FormNode } from '../index.js';
import { type FieldBinding, useField } from '../react.js';
import type { ChoiceSlots, FormUIOptions, FormWidgets, ValueWidgetProps } from './types.js';
import {
  DefaultMultiSelect,
  DefaultRadio,
  DefaultSelect as Select,
} from './widgets/choice/choice.js';
import { useChoiceOptions } from './widgets/choice/options.js';
import { DateWidget } from './widgets/input/date.js';
import {
  CheckboxWidget,
  CurrencyWidget,
  FileWidget,
  NumberWidget,
  SwitchWidget,
  TelWidget,
  TextareaWidget,
  TextWidget,
} from './widgets/input/index.js';
import { DefaultMatrix } from './widgets/matrix/matrix.js';
import { RichTextWidget } from './widgets/rich-text/index.js';

export type {
  ArrayButtonProps,
  ArrayDragHandleProps,
  FieldArrayItemProps,
  FieldArrayProps,
} from './array.js';
export { FieldArray, FieldArrayItem } from './array.js';
export type { ButtonProps } from './button.js';
export { Button } from './button.js';
export * from './types.js';

/** Built-in select renderer that a project can wrap with its own styling. */
export const DefaultSelect = Select;

const defaults: FormWidgets = {
  text: TextWidget,
  textarea: TextareaWidget,
  tel: TelWidget,
  date: DateWidget,
  file: FileWidget,
  checkbox: CheckboxWidget,
  switch: SwitchWidget,
  richText: RichTextWidget,
  number: NumberWidget,
  currency: CurrencyWidget,
  select: DefaultSelect,
  multiSelect: DefaultMultiSelect,
  radio: DefaultRadio,
  matrix: DefaultMatrix,
};

type Widget = JSXElementConstructor<never>;
type RegisterDraft = NonNullable<FieldBinding<unknown>['registerDraft']>;

interface Placement<T, TData> {
  /** Optional configuration for this placement. */
  config?: Partial<FieldUIFor<T, TData>>;
  /** Widget override for this placement. */
  widget?: Widget;
  /** Optional rich choice adornments. */
  optionSlots?: ChoiceSlots<TData>;
  /** Class on the field wrapper. */
  className?: string;
  /** Accessible name for a field without a visible label. */
  'aria-label'?: string;
}

/** Props for a widget that reads a live form node.
 * @typeParam T - Editable value.
 * @typeParam TData - Optional data carried by each choice. */
export interface FieldProps<T, TData = unknown> extends Placement<T, TData> {
  /** Live node from the app's form model. */
  node: FormNode<T, TData>;
}

/** Props for reusing a binding from the caller's component.
 * @typeParam T - Editable value.
 * @typeParam TData - Optional data carried by each choice. */
export interface BoundFieldProps<T, TData = unknown> extends Placement<T, TData> {
  /** Binding returned by useField. */
  binding: FieldBinding<T, TData>;
}

interface FieldComponents {
  Field<T, TData = unknown>(props: FieldProps<T, TData>): React.JSX.Element;
  BoundField<T, TData = unknown>(props: BoundFieldProps<T, TData>): React.JSX.Element;
}

function effectiveUI<T, TData>(
  binding: FieldBinding<T, TData>,
  override?: Partial<FieldUIFor<T, TData>>,
): FieldUI<TData> {
  const current = binding.ui;
  const kind = override?.kind ?? current?.kind;
  const base =
    override?.kind && current?.kind !== override.kind
      ? { label: current?.label, description: current?.description }
      : current;
  if (kind === undefined && typeof binding.value !== 'string') {
    throw new Error('Choose a Joinbud field kind that can edit this value.');
  }
  return { ...base, ...override, kind: kind ?? 'textarea' } as FieldUI<TData>;
}

function renderWidget<Props extends object>(widget: Widget, props: Props) {
  // Config and registry select the kind at the boundary. Its public props are
  // checked when a widget is supplied to the registry or a placement.
  const Component = widget as JSXElementConstructor<Props>;
  return <Component {...props} />;
}

type ChoiceConfig<T> = Extract<FieldUI<T>, { kind: 'radio' | 'select' | 'multiSelect' }>;

function ChoiceControl<TData>({
  config,
  widget,
  base,
  optionSlots,
}: {
  config: ChoiceConfig<TData>;
  widget: Widget;
  base: ValueWidgetProps<unknown>;
  optionSlots?: ChoiceSlots<TData>;
}) {
  const value = base.value;
  const selected = Array.isArray(value)
    ? (value as string[])
    : typeof value === 'string' && value !== ''
      ? [value]
      : [];
  const lookup = 'vlookup' in config && config.vlookup === true;
  if (!config.options) throw new Error(`Joinbud ${config.kind} requires options.`);
  if (
    lookup &&
    (typeof config.options === 'function' ||
      ('load' in config.options && typeof config.options.resolveSelected !== 'function'))
  ) {
    throw new Error('A remote Joinbud lookup requires both load and resolveSelected.');
  }
  const options = useChoiceOptions(config.options, selected, {
    lookup,
    active: !base.control.hidden,
  });
  const tree = 'tree' in config && config.tree === true;
  const placeholder = config.placeholder;
  const shared = { ...base, ...options, optionSlots, placeholder };

  if (config.kind === 'radio') return renderWidget(widget, shared);
  if (config.kind === 'multiSelect') {
    const chips =
      config.chips?.mode === 'capped'
        ? { mode: 'capped' as const, maxRows: config.chips.maxRows ?? 1 }
        : config.chips;
    return renderWidget(widget, { ...shared, chips, tree });
  }
  return renderWidget(widget, {
    ...shared,
    selectedOption: options.selectedOptions[0],
    layout: config.optionLayout === 'rich' || lookup || tree || optionSlots ? 'rich' : 'native',
    tree,
  });
}

function InputControl({
  widget,
  config,
  base,
  register,
}: {
  widget: Widget;
  config: FieldUI;
  base: ValueWidgetProps<unknown>;
  register?: RegisterDraft;
}) {
  const [draftVersion, setDraftVersion] = useState(0);
  const draft = useRef<ReturnType<RegisterDraft> | undefined>(undefined);
  const formatted =
    config.kind === 'number' ||
    config.kind === 'currency' ||
    config.kind === 'date' ||
    ('format' in config && !!config.format);
  useEffect(() => {
    if (!register || !formatted) return;
    const handle = register(() => setDraftVersion((version) => version + 1));
    draft.current = handle;
    return () => {
      draft.current = undefined;
      handle.dispose();
    };
  }, [register, formatted]);
  return renderWidget(widget, {
    ...config,
    ...base,
    useGrouping: 'grouping' in config ? config.grouping : undefined,
    draftVersion,
    reportDraftIssue: (message?: string) => draft.current?.setIssue(message),
  });
}

/** Construct a reusable set of field components for one app or design system.
 * @param options - Widget overrides and named variants. */
export function createFormUI(options: FormUIOptions = {}): FieldComponents {
  const { widgets, variants } = options;
  // biome-ignore lint/correctness/noComponentHookFactories: A project creates its preset once at module scope.
  function BoundField<T, TData = unknown>({
    binding,
    config,
    widget,
    optionSlots,
    className,
    'aria-label': ariaLabel,
  }: BoundFieldProps<T, TData>) {
    const current = effectiveUI<T, TData>(binding, config);
    const kind = current.kind ?? 'textarea';
    const descriptionId = useId();
    const labelId = useId();
    const variant = current.variant ? variants?.[current.variant] : undefined;
    const Widget =
      widget ??
      (variant?.kind === kind ? variant.widget : undefined) ??
      (kind === 'custom' ? undefined : (widgets?.[kind] ?? defaults[kind]));
    if (!Widget)
      throw new Error(`No Joinbud widget is registered for "${current.variant ?? kind}".`);

    const descriptions = [
      current.description ? descriptionId : undefined,
      binding.control['aria-describedby'],
    ]
      .filter(Boolean)
      .join(' ');
    const base = {
      value: binding.value,
      onValueChange: binding.write,
      control: {
        ...binding.control,
        'aria-describedby': descriptions || undefined,
        'aria-label': ariaLabel,
        'aria-labelledby': current.label && !ariaLabel ? labelId : undefined,
      },
    };
    let child: React.JSX.Element;
    switch (current.kind) {
      case 'radio':
      case 'select':
      case 'multiSelect':
        child = (
          <ChoiceControl base={base} config={current} widget={Widget} optionSlots={optionSlots} />
        );
        break;
      case 'matrix':
        if (!current.axes) throw new Error('A Joinbud matrix requires rows and columns.');
        child = renderWidget(Widget, { ...base, axes: current.axes, selection: current.selection });
        break;
      case 'custom':
        child = renderWidget(Widget, { ...base, settings: current.settings });
        break;
      default:
        child = (
          <InputControl
            key={`${binding.control['data-joinbud-field']}:${kind}`}
            base={base}
            config={current as FieldUI}
            widget={Widget}
            register={binding.registerDraft}
          />
        );
    }
    return (
      <div
        className={className ? `joinbud-field ${className}` : 'joinbud-field'}
        hidden={base.control.hidden}
      >
        {current.label && (
          <label id={labelId} htmlFor={base.control.id}>
            {current.label}
          </label>
        )}
        {child}
        {current.description && (
          <div className="joinbud-field-description" id={descriptionId}>
            {current.description}
          </div>
        )}
        {binding.messages.length > 0 && (
          <div className="joinbud-field-errors" id={binding.errorId} aria-live="polite">
            {binding.messages.join(' ')}
          </div>
        )}
      </div>
    );
  }

  // biome-ignore lint/correctness/noComponentHookFactories: The returned component retains the preset for its lifetime.
  function Field<T, TData = unknown>({ node, ...placement }: FieldProps<T, TData>) {
    return <BoundField<T, TData> {...placement} binding={useField(node)} />;
  }

  return { Field, BoundField };
}

const builtIn = createFormUI();
/** Render an existing form node with the built-in widgets. */
export const Field = builtIn.Field;
/** Render a binding the caller already created with useField. */
export const BoundField = builtIn.BoundField;
