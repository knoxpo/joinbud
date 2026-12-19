import type { ReactNode } from 'react';
import type { ChoiceEntry, RadioWidgetProps } from '../../types.js';
import { ChoiceContent, ChoiceNotice, choiceScope } from './content.js';

export function DefaultRadio<TData>({
  value,
  control,
  className,
  onValueChange,
  options,
  optionSlots,
  resultsRequest,
}: RadioWidgetProps<TData>) {
  function renderChoices(choices: readonly ChoiceEntry<TData>[], groupDisabled = false): ReactNode {
    return choices.map((choice) => {
      const disabled = groupDisabled || choice.disabled;
      if (choice.value === undefined) {
        return (
          <fieldset className="jb-choice-radio-group" key={choice.id} disabled={disabled}>
            <legend>{choice.label}</legend>
            {renderChoices(choice.children, disabled)}
          </fieldset>
        );
      }

      return (
        <div key={choice.value}>
          <label className="jb-choice-radio">
            <input
              type="radio"
              name={control.id}
              value={choice.value}
              checked={value === choice.value}
              disabled={control.disabled || disabled}
              aria-label={choice.label}
              aria-description={choice.subtitle}
              aria-describedby={control['aria-describedby']}
              aria-invalid={control['aria-invalid']}
              onChange={(event) => {
                if (event.currentTarget.checked && !control['aria-readonly']) {
                  onValueChange(event.currentTarget.value);
                }
              }}
            />
            <ChoiceContent option={choice} placement="list" slots={optionSlots} />
          </label>
          {choice.children && renderChoices(choice.children, groupDisabled)}
        </div>
      );
    });
  }

  const { disabled, onBlur, ...attributes } = control;
  return (
    <div
      {...attributes}
      role="radiogroup"
      tabIndex={disabled ? undefined : -1}
      aria-disabled={disabled || undefined}
      data-joinbud-field={disabled ? undefined : attributes['data-joinbud-field']}
      data-joinbud-choice={choiceScope}
      className={className}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onBlur();
      }}
    >
      {renderChoices(options)}
      <ChoiceNotice {...resultsRequest} />
    </div>
  );
}
