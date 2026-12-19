import type { ReactElement } from 'react';
import type { ChoiceEntry, SelectWidgetProps } from '../../types.js';
import { ChoiceNotice, choiceScope } from './content.js';

function plainOptions<TData>(
  choices: readonly ChoiceEntry<TData>[],
  inheritedDisabled = false,
): ReactElement<{ value: string }>[] {
  return choices.flatMap((choice) => {
    const items: ReactElement<{ value: string }>[] = [];
    if (choice.value !== undefined) {
      items.push(
        <option
          disabled={inheritedDisabled || choice.disabled}
          key={choice.value}
          value={choice.value}
        >
          {choice.label}
        </option>,
      );
    }
    if (choice.children) {
      items.push(
        ...plainOptions(
          choice.children,
          inheritedDisabled || (choice.value === undefined && choice.disabled),
        ),
      );
    }
    return items;
  });
}

export function NativeSelect<TData>({
  value,
  onValueChange,
  control,
  className,
  options,
  selectedOption,
  placeholder,
  resultsRequest,
  selectedRequest,
}: SelectWidgetProps<TData>) {
  const plain = plainOptions(options);
  const hasValue = plain.some((option) => option.props.value === value);
  return (
    <div data-joinbud-choice={choiceScope} hidden={control.hidden} className={className}>
      <div className="jb-choice-native-wrap">
        <select
          {...control}
          className="jb-choice-native"
          value={value}
          data-placeholder={value === '' && !hasValue ? '' : undefined}
          onChange={(event) => {
            if (!control['aria-readonly']) onValueChange(event.currentTarget.value);
          }}
        >
          {value !== '' && !hasValue && (
            <option value={value}>{selectedOption?.label ?? value}</option>
          )}
          {!hasValue && value === '' && (
            <option value="" disabled>
              {placeholder ?? 'Select an option'}
            </option>
          )}
          {options.map((entry) =>
            entry.value === undefined ? (
              <optgroup disabled={entry.disabled} key={entry.id} label={entry.label}>
                {plainOptions(entry.children, entry.disabled)}
              </optgroup>
            ) : (
              plainOptions([entry])
            ),
          )}
        </select>
        <span className="jb-choice-chevron" aria-hidden="true" />
      </div>
      <ChoiceNotice {...resultsRequest} />
      <ChoiceNotice {...selectedRequest} />
    </div>
  );
}
