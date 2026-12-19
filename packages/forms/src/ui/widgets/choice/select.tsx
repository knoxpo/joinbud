import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { ChoiceEntry, MultiSelectWidgetProps, SelectWidgetProps } from '../../types.js';
import { ChoiceChips } from './chips.js';
import { ChoiceContent, ChoiceNotice, choiceScope } from './content.js';
import { NativeSelect } from './native-select.js';

const itemSelector = '[data-choice-item]';

type RichChoiceProps<TData> = Pick<
  SelectWidgetProps<TData>,
  | 'control'
  | 'className'
  | 'options'
  | 'optionSlots'
  | 'tree'
  | 'search'
  | 'resultsRequest'
  | 'selectedRequest'
> & {
  selected: readonly string[];
  onSelect(value: string): void;
  multiple?: boolean;
  children: ReactNode;
};

function RichChoice<TData>({
  control,
  className,
  options,
  optionSlots,
  tree,
  search,
  resultsRequest,
  selectedRequest,
  selected,
  onSelect,
  multiple,
  children,
}: RichChoiceProps<TData>) {
  const [open, setOpen] = useState(false);
  const [expandedBranches, setExpandedBranches] = useState<ReadonlySet<string>>(new Set());
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const listId = `${control.id}-choices`;
  const locked = control.disabled || control['aria-readonly'];
  const show = open && !locked && !control.hidden;

  useEffect(() => {
    if (show) (searchInput.current ?? list.current)?.focus();
  }, [show]);

  function openMenu() {
    if (search?.resetOnOpen) search.setQuery('');
    setOpen(true);
  }

  function close() {
    trigger.current?.focus();
    setOpen(false);
  }

  function toggleBranch(key: string) {
    setExpandedBranches((current) => {
      const updated = new Set(current);
      if (updated.has(key)) updated.delete(key);
      else updated.add(key);
      return updated;
    });
  }

  function pick(value: string) {
    onSelect(value);
    if (!multiple) close();
  }

  function moveFocus(event: KeyboardEvent<HTMLDivElement | HTMLInputElement>) {
    if (!(event.target instanceof HTMLElement)) return;
    const fromSearch = event.target === searchInput.current;
    const item = event.target.closest<HTMLElement>(itemSelector);
    if (!fromSearch && !item && event.target !== list.current) return;
    const items = [...(list.current?.querySelectorAll<HTMLElement>(itemSelector) ?? [])];
    const index = item ? items.indexOf(item) : -1;
    let next: number;
    switch (event.key) {
      case 'ArrowDown':
        next = Math.min(index + 1, items.length - 1);
        break;
      case 'ArrowUp':
        next = index < 0 ? items.length - 1 : Math.max(0, index - 1);
        break;
      case 'Home':
        if (fromSearch) return;
        next = 0;
        break;
      case 'End':
        if (fromSearch) return;
        next = items.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    items[next]?.focus();
  }

  function handleSearchKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter' || !search?.selectOnEnter) {
      moveFocus(event);
      return;
    }
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    event.preventDefault();
    const query = event.currentTarget.value.trim();
    if (!query || tree) return;

    const exact = options.find(
      (entry) =>
        entry.value !== undefined &&
        !entry.disabled &&
        !entry.children?.length &&
        (entry.value === query || entry.label === query),
    );
    if (exact?.value !== undefined) pick(exact.value);
  }

  function renderChoices(
    entries: readonly ChoiceEntry<TData>[],
    path = '',
    groupDisabled = false,
  ): ReactNode {
    return entries.map((entry) => {
      const key = `${path}/${entry.value === undefined ? `group:${entry.id}` : `option:${entry.value}`}`;
      const disabled = groupDisabled || entry.disabled === true;
      const childrenDisabled = entry.value === undefined ? disabled : groupDisabled;
      const branch = tree && !!entry.children?.length;
      const expanded = branch && expandedBranches.has(key);
      const branchId = `${listId}-${encodeURIComponent(JSON.stringify(key))}`;

      if (!tree && entry.value === undefined) {
        return (
          <fieldset className="jb-choice-group" key={key}>
            <legend className="jb-choice-group-title">{entry.label}</legend>
            {renderChoices(entry.children, key, childrenDisabled)}
          </fieldset>
        );
      }

      const checked = entry.value !== undefined && selected.includes(entry.value);
      function choose() {
        if (entry.value === undefined) toggleBranch(key);
        else if (!disabled) pick(entry.value);
      }

      const rowProps = {
        className: 'jb-choice-row',
        'data-choice-item': '',
        'aria-label': entry.label,
        'aria-description': entry.value === undefined ? undefined : entry.subtitle,
        'aria-selected': entry.value === undefined ? undefined : checked,
        'aria-disabled': entry.value !== undefined && disabled ? true : undefined,
        onClick(event: MouseEvent<HTMLDivElement>) {
          if (event.target instanceof Element && event.target.closest('[data-choice-expander]')) {
            toggleBranch(key);
          } else {
            choose();
          }
        },
        onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            choose();
          }
          if (tree && event.key === 'ArrowRight' && branch) {
            event.preventDefault();
            if (!expanded) toggleBranch(key);
            else
              event.currentTarget.nextElementSibling
                ?.querySelector<HTMLElement>(itemSelector)
                ?.focus();
          }
          if (tree && event.key === 'ArrowLeft') {
            event.preventDefault();
            if (expanded) toggleBranch(key);
            else {
              const group = event.currentTarget.parentElement?.parentElement;
              if (
                group instanceof HTMLFieldSetElement &&
                group.previousElementSibling instanceof HTMLElement
              ) {
                group.previousElementSibling.focus();
              }
            }
          }
        },
      };
      const content = (
        <>
          {branch && (
            <span className="jb-choice-expander" aria-hidden="true" data-choice-expander="" />
          )}
          {multiple && entry.value !== undefined && (
            <span className="jb-choice-box" aria-hidden="true" />
          )}
          {entry.value === undefined ? (
            entry.label
          ) : (
            <ChoiceContent option={entry} placement="list" slots={optionSlots} />
          )}
          {!multiple && entry.value !== undefined && (
            <span className="jb-choice-check" aria-hidden="true" />
          )}
        </>
      );
      return (
        <div key={key} role="presentation">
          {tree ? (
            <div
              role="treeitem"
              {...rowProps}
              tabIndex={-1}
              aria-expanded={branch ? expanded : undefined}
              aria-owns={expanded ? branchId : undefined}
            >
              {content}
            </div>
          ) : (
            <div role="option" {...rowProps} tabIndex={-1}>
              {content}
            </div>
          )}
          {entry.children && (!tree || expanded) && (
            <fieldset
              id={branchId}
              aria-label={entry.label}
              className={tree ? 'jb-choice-branch' : 'jb-choice-group'}
            >
              {renderChoices(entry.children, key, childrenDisabled)}
            </fieldset>
          )}
        </div>
      );
    });
  }

  const { onBlur, ...attributes } = control;
  const listProps = {
    id: listId,
    ref: list,
    'aria-labelledby': control['aria-labelledby'] ?? control.id,
    'aria-multiselectable': multiple || undefined,
    className: 'jb-choice-list',
    tabIndex: -1,
    onKeyDown: moveFocus,
  };
  return (
    <fieldset
      className={className}
      data-joinbud-choice={choiceScope}
      hidden={control.hidden}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setOpen(false);
          onBlur();
        }
      }}
      onKeyDown={(event) => {
        if (show && event.key === 'Escape') {
          event.preventDefault();
          close();
        }
      }}
    >
      <div className="jb-choice-anchor">
        <button
          {...attributes}
          ref={trigger}
          type="button"
          className="jb-choice-trigger"
          data-placeholder={selected.length === 0 ? '' : undefined}
          aria-haspopup={tree ? 'tree' : 'listbox'}
          aria-expanded={show}
          aria-controls={show ? listId : undefined}
          onClick={() => {
            if (locked) return;
            if (show) setOpen(false);
            else openMenu();
          }}
          onKeyDown={(event) => {
            if (!locked && !show && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
              event.preventDefault();
              openMenu();
            }
          }}
        >
          <span className="jb-choice-value">{children}</span>
          <span className="jb-choice-chevron" aria-hidden="true" />
        </button>
        {show && (
          <div className="jb-choice-popup">
            {search && (
              <div className="jb-choice-search-wrap">
                <span className="jb-choice-search-icon" aria-hidden="true" />
                <input
                  className="jb-choice-search"
                  type="search"
                  aria-label={search.label ?? 'Search choices'}
                  inputMode={search.inputMode}
                  ref={searchInput}
                  value={search.query}
                  onChange={(event) => search.setQuery(event.currentTarget.value)}
                  onKeyDown={handleSearchKeys}
                />
              </div>
            )}
            <ChoiceNotice
              {...resultsRequest}
              retry={
                resultsRequest.retry &&
                (() => {
                  (searchInput.current ?? list.current)?.focus();
                  resultsRequest.retry?.();
                })
              }
            />
            {tree ? (
              <div role="tree" {...listProps}>
                {renderChoices(options)}
              </div>
            ) : (
              <div role="listbox" {...listProps}>
                {renderChoices(options)}
              </div>
            )}
            {resultsRequest.status === 'ready' && options.length === 0 && (
              <div className="jb-choice-notice" role="status">
                No choices found
              </div>
            )}
          </div>
        )}
      </div>
      <ChoiceNotice {...selectedRequest} />
    </fieldset>
  );
}

/** Built-in select renderer that a project can wrap with its own styling.
 * @typeParam TData - Optional data carried by each choice.
 * @param props - Value, options and control attributes supplied by the field.
 * @returns A native select, or the searchable list for rich, tree and lookup choices. */
export function DefaultSelect<TData>(props: SelectWidgetProps<TData>) {
  if (props.layout === 'native' && !props.tree && !props.search) return <NativeSelect {...props} />;
  return (
    <RichChoice
      {...props}
      selected={props.value ? [props.value] : []}
      onSelect={props.onValueChange}
    >
      {props.selectedOption && props.value ? (
        <ChoiceContent
          option={props.selectedOption}
          placement="trigger"
          slots={props.optionSlots}
        />
      ) : (
        props.value || props.placeholder || 'Select an option'
      )}
    </RichChoice>
  );
}

export function DefaultMultiSelect<TData>(props: MultiSelectWidgetProps<TData>) {
  const options =
    props.selectedOptions.length > 0
      ? props.selectedOptions
      : props.value.map((value) => ({ value, label: value }));
  return (
    <RichChoice
      {...props}
      selected={props.value}
      multiple
      onSelect={(value) =>
        props.onValueChange(
          props.value.includes(value)
            ? props.value.filter((id) => id !== value)
            : [...props.value, value],
        )
      }
    >
      {options.length ? (
        <ChoiceChips options={options} chips={props.chips} slots={props.optionSlots} />
      ) : (
        props.placeholder || 'Select options'
      )}
    </RichChoice>
  );
}
