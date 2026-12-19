import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ChoiceOption, DateFormat, InputWidgetProps, SelectWidgetProps } from '../../types.js';
import { DefaultSelect } from '../choice/select.js';
import {
  type CalendarDate,
  calendarDays,
  calendarWeekday,
  calendarYears,
  canShiftCalendarMonth,
  clampCalendarDate,
  formatCalendarDate,
  formatDateText,
  isCalendarDateAvailable,
  isCalendarMonthAvailable,
  localToday,
  maskDateEdit,
  normalizeDateFormat,
  parseCalendarDate,
  parseDateText,
  shiftCalendarDays,
  shiftCalendarMonths,
  toCalendarDateObject,
} from './calendar.js';

const fullDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'full', timeZone: 'UTC' });
const calendarMonth = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const monthName = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' });
const monthNames = Array.from({ length: 12 }, (_, month) =>
  monthName.format(new Date(Date.UTC(2000, month, 1))),
);
const weekdays = [
  ['Sun', 'Sunday'],
  ['Mon', 'Monday'],
  ['Tue', 'Tuesday'],
  ['Wed', 'Wednesday'],
  ['Thu', 'Thursday'],
  ['Fri', 'Friday'],
  ['Sat', 'Saturday'],
] as const;
const weekStarts = [0, 7, 14, 21, 28, 35];

interface DateEditVersion {
  model: string;
  format: DateFormat;
  version?: number;
}

interface DateDraft extends DateEditVersion {
  text: string;
  composing?: boolean;
}

function navigateDay(
  event: KeyboardEvent<HTMLTableElement>,
  date: CalendarDate,
): CalendarDate | undefined {
  switch (event.key) {
    case 'ArrowLeft':
    case 'ArrowRight': {
      const { defaultView } = event.currentTarget.ownerDocument;
      const rtl = defaultView?.getComputedStyle(event.currentTarget).direction === 'rtl';
      return shiftCalendarDays(date, (event.key === 'ArrowLeft') === rtl ? 1 : -1);
    }
    case 'ArrowUp':
      return shiftCalendarDays(date, -7);
    case 'ArrowDown':
      return shiftCalendarDays(date, 7);
    case 'Home':
      return shiftCalendarDays(date, -calendarWeekday(date));
    case 'End':
      return shiftCalendarDays(date, 6 - calendarWeekday(date));
    case 'PageUp':
      return shiftCalendarMonths(date, event.shiftKey ? -12 : -1);
    case 'PageDown':
      return shiftCalendarMonths(date, event.shiftKey ? 12 : 1);
  }
}

function positionCalendar(container: HTMLElement, popup: HTMLElement) {
  const document = container.ownerDocument;
  const rtl = document.defaultView?.getComputedStyle(container).direction === 'rtl';
  const anchor = container.getBoundingClientRect();
  const width = popup.getBoundingClientRect().width;
  const viewport = document.documentElement.clientWidth;
  const start = rtl ? anchor.right - width : anchor.left;
  const end = rtl ? anchor.left : anchor.right - width;
  const overflow = (left: number) => Math.max(0, -left) + Math.max(0, left + width - viewport);
  const alignEnd = overflow(end) < overflow(start);
  const aligned = alignEnd ? end : start;
  const left = Math.min(Math.max(0, aligned), Math.max(0, viewport - width));

  if (alignEnd) popup.dataset.joinbudDateAlign = 'end';
  else delete popup.dataset.joinbudDateAlign;
  popup.style.setProperty('--joinbud-date-shift', `${left - aligned}px`);
}

function yearOption(year: number): ChoiceOption {
  return { value: String(year), label: String(year).padStart(4, '0') };
}

function CalendarPeriod({
  date,
  captionId,
  earliest,
  latest,
  onNavigate,
}: {
  date: CalendarDate;
  captionId: string;
  earliest?: CalendarDate;
  latest?: CalendarDate;
  onNavigate(date: CalendarDate): void;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const { month, year } = date;
  const months = monthNames.map((label, index) => ({
    label,
    value: String(index + 1),
    disabled: !isCalendarMonthAvailable(year, index + 1, earliest, latest),
  }));
  const selectedYear = yearOption(year);
  const disabled = !!earliest && !isCalendarDateAvailable(earliest, earliest, latest);

  function control(label: 'Month' | 'Year'): SelectWidgetProps['control'] {
    const controlId = `${id}-${label.toLowerCase()}`;
    return {
      id: controlId,
      'aria-label': label,
      'aria-describedby': captionId,
      'data-joinbud-field': controlId,
      'aria-invalid': false,
      'aria-readonly': false,
      hidden: false,
      disabled,
      onBlur() {},
    };
  }

  return (
    <div data-joinbud-date-period>
      <DefaultSelect
        className="jb-date-month-choice"
        control={control('Month')}
        layout="rich"
        tree={false}
        options={months}
        value={String(month)}
        selectedOption={months[month - 1]}
        resultsRequest={{ status: 'ready' }}
        selectedRequest={{ status: 'idle' }}
        onValueChange={(next) => onNavigate(shiftCalendarMonths(date, Number(next) - month))}
      />
      <DefaultSelect
        className="jb-date-year-choice"
        control={control('Year')}
        layout="rich"
        tree={false}
        options={calendarYears(year, query, earliest?.year, latest?.year).map(yearOption)}
        value={selectedYear.value}
        selectedOption={selectedYear}
        resultsRequest={{ status: 'ready' }}
        selectedRequest={{ status: 'idle' }}
        search={{
          query,
          setQuery,
          label: 'Search years',
          inputMode: 'numeric',
          selectOnEnter: true,
          resetOnOpen: true,
        }}
        onValueChange={(next) => onNavigate(shiftCalendarMonths(date, (Number(next) - year) * 12))}
      />
    </div>
  );
}

export function DateWidget({
  control,
  value,
  onValueChange,
  className,
  autoComplete,
  dateFormat,
  min,
  max,
  placeholder,
  reportDraftIssue,
  draftVersion,
}: InputWidgetProps<string>) {
  const [draft, setDraft] = useState<DateDraft>();
  const [calendarDate, setCalendarDate] = useState<CalendarDate>();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const replacedSelection = useRef(false);
  const composition = useRef<DateEditVersion | undefined>(undefined);
  const opener = useRef<HTMLElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const activeDay = useRef<HTMLButtonElement>(null);
  const focusGrid = useRef(false);
  const dialogId = useId();
  const monthId = useId();
  const formatId = `${dialogId}-format`;
  const format = normalizeDateFormat(dateFormat);
  const committed = parseCalendarDate(value);
  const earliest = min ? parseCalendarDate(min) : undefined;
  const latest = max ? parseCalendarDate(max) : undefined;
  const { onBlur, ...inputControl } = control;
  const actionDescription =
    [control['aria-labelledby'], control['aria-describedby']].filter(Boolean).join(' ') ||
    undefined;
  const readOnly = control['aria-readonly'];
  const editable = !readOnly && !control.disabled && !control.hidden;
  const editVersion = { model: value, format, version: draftVersion };
  const isCurrent = (edit: DateEditVersion) =>
    editable && edit.model === value && edit.format === format && edit.version === draftVersion;
  const currentDraft = draft && isCurrent(draft) ? draft : undefined;
  const display = currentDraft?.text ?? (committed ? formatDateText(committed, format) : value);
  const shown = editable ? calendarDate : undefined;
  const open = shown !== undefined;

  useEffect(() => {
    if (draft && !currentDraft) {
      setDraft(undefined);
      reportDraftIssue?.();
    }
  }, [currentDraft, draft, reportDraftIssue]);

  useEffect(() => {
    if (!editable && calendarDate) setCalendarDate(undefined);
  }, [calendarDate, editable]);

  useEffect(() => {
    const element = input.current;
    if (!element) return;
    const rememberSelection = () => {
      replacedSelection.current = element.selectionStart !== element.selectionEnd;
    };
    element.addEventListener('beforeinput', rememberSelection);
    return () => element.removeEventListener('beforeinput', rememberSelection);
  }, []);

  useLayoutEffect(() => {
    const container = root.current;
    const popup = dialog.current;
    const view = container?.ownerDocument.defaultView;
    if (!open || !container || !popup || !view) return;
    const position = () => positionCalendar(container, popup);
    position();
    view.addEventListener('resize', position);
    view.addEventListener('scroll', position, true);
    return () => {
      view.removeEventListener('resize', position);
      view.removeEventListener('scroll', position, true);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!shown || !focusGrid.current) return;
    (activeDay.current ?? dialog.current)?.focus();
    focusGrid.current = false;
  }, [shown]);

  useEffect(() => {
    const container = root.current;
    if (!open || !container) return;
    const document = container.ownerDocument;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && container.contains(event.target)) return;
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && container.contains(focused)) focused.blur();
      setCalendarDate(undefined);
    };
    document.addEventListener('pointerdown', dismiss, true);
    return () => document.removeEventListener('pointerdown', dismiss, true);
  }, [open]);

  function moveCalendar(next: CalendarDate, focus = false) {
    focusGrid.current = focus;
    setCalendarDate(clampCalendarDate(next, earliest, latest));
  }

  function openCalendar(from: HTMLElement) {
    if (!editable) return;
    opener.current = from;
    moveCalendar(committed ?? localToday(), true);
  }

  function closeCalendar(restoreFocus = false) {
    if (restoreFocus) opener.current?.focus();
    focusGrid.current = false;
    setCalendarDate(undefined);
  }

  function commit(next: string) {
    if (!editable) return;
    setDraft(undefined);
    onValueChange(next);
    reportDraftIssue?.();
  }

  function typeDate(element: HTMLInputElement, event?: InputEvent, replaced?: boolean) {
    if (!editable) return;
    const { value: raw, selectionStart, selectionEnd, selectionDirection } = element;
    const { text, start, end } = maskDateEdit(
      {
        text: raw,
        previous: display,
        start: selectionStart ?? raw.length,
        end: selectionEnd ?? raw.length,
        inputType: event?.inputType,
        data: event?.data,
        replacedSelection: replaced,
      },
      format,
    );
    // Update the caret with the masked value, even when the model stays the same.
    if (text !== raw) element.value = text;
    if (
      element.ownerDocument.activeElement === element &&
      (text !== raw || start !== selectionStart || end !== selectionEnd)
    ) {
      element.setSelectionRange(start, end, selectionDirection ?? undefined);
    }
    if (!text) {
      commit('');
      return;
    }
    const date = parseDateText(text, format);
    if (date && isCalendarDateAvailable(date, earliest, latest)) {
      commit(formatCalendarDate(date));
      if (open) moveCalendar(date);
      return;
    }
    setDraft({ text, ...editVersion });
    reportDraftIssue?.(
      date ? 'Enter a date within the allowed range.' : `Enter a date in ${format} format.`,
    );
  }

  const days = shown ? calendarDays(shown) : [];
  const focusedDate = shown && formatCalendarDate(shown);
  const today = open && formatCalendarDate(localToday());

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape is delegated from the focusable controls in this date widget.
    <div
      ref={root}
      className={className}
      data-joinbud-input="joinbud-input"
      data-joinbud-widget="date"
      data-joinbud-date
      data-joinbud-date-open={open || undefined}
      hidden={control.hidden}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        if (!event.relatedTarget && focusGrid.current) return;
        closeCalendar();
        onBlur();
      }}
      onKeyDown={(event) => {
        if (
          event.key === 'Escape' &&
          open &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          event.stopPropagation();
          closeCalendar(true);
        }
      }}
    >
      <div data-joinbud-date-control>
        <input
          {...inputControl}
          ref={input}
          data-joinbud-date-value
          type="text"
          inputMode="numeric"
          autoComplete={autoComplete}
          readOnly={readOnly}
          placeholder={placeholder ?? format}
          value={display}
          aria-describedby={[control['aria-describedby'], formatId].filter(Boolean).join(' ')}
          aria-invalid={control['aria-invalid'] || (!!currentDraft && !currentDraft.composing)}
          onChange={(event) => {
            const native = event.nativeEvent as InputEvent;
            const replaced = replacedSelection.current;
            replacedSelection.current = false;
            if (composition.current || native.isComposing) {
              composition.current ??= editVersion;
              const edit = composition.current;
              if (isCurrent(edit))
                setDraft({ text: event.currentTarget.value, ...edit, composing: true });
            } else {
              typeDate(event.currentTarget, native, replaced);
            }
          }}
          onCompositionStart={() => {
            if (editable) composition.current = editVersion;
          }}
          onCompositionEnd={(event) => {
            const edit = composition.current;
            composition.current = undefined;
            if (edit && isCurrent(edit)) typeDate(event.currentTarget);
          }}
          onKeyDown={(event) => {
            if (
              event.key === 'ArrowDown' &&
              editable &&
              !open &&
              !event.nativeEvent.isComposing &&
              !composition.current
            ) {
              event.preventDefault();
              openCalendar(event.currentTarget);
            }
          }}
        />
        <span id={formatId} data-joinbud-date-format>
          Date format {format}. Separators are added as you type.
        </span>
        {(value || currentDraft) && editable && (
          <button
            data-joinbud-date-clear
            type="button"
            aria-label="Clear date"
            aria-describedby={actionDescription}
            onClick={() => {
              input.current?.focus();
              commit('');
              closeCalendar();
            }}
          >
            <span aria-hidden="true">×</span>
          </button>
        )}
        <button
          data-joinbud-date-trigger
          type="button"
          aria-label="Open calendar"
          aria-describedby={actionDescription}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? dialogId : undefined}
          disabled={!editable}
          onClick={(event) => {
            if (open) closeCalendar();
            else openCalendar(event.currentTarget);
          }}
        >
          <span data-joinbud-date-icon aria-hidden="true" />
        </button>
      </div>
      {shown && (
        <div
          ref={dialog}
          id={dialogId}
          data-joinbud-date-dialog
          role="dialog"
          aria-label="Choose date"
          tabIndex={-1}
        >
          <div data-joinbud-date-header>
            <button
              data-joinbud-date-nav
              data-direction="previous"
              type="button"
              aria-label="Previous month"
              aria-disabled={!canShiftCalendarMonth(shown, -1, earliest, latest)}
              onClick={() => {
                if (canShiftCalendarMonth(shown, -1, earliest, latest))
                  moveCalendar(shiftCalendarMonths(shown, -1));
              }}
            />
            <span id={monthId} data-joinbud-date-month aria-live="polite" aria-atomic="true">
              {calendarMonth.format(toCalendarDateObject(shown))}
            </span>
            <CalendarPeriod
              date={shown}
              captionId={monthId}
              earliest={earliest}
              latest={latest}
              onNavigate={moveCalendar}
            />
            <button
              data-joinbud-date-nav
              data-direction="next"
              type="button"
              aria-label="Next month"
              aria-disabled={!canShiftCalendarMonth(shown, 1, earliest, latest)}
              onClick={() => {
                if (canShiftCalendarMonth(shown, 1, earliest, latest))
                  moveCalendar(shiftCalendarMonths(shown, 1));
              }}
            />
          </div>
          {/* biome-ignore-start lint/a11y/noNoninteractiveElementToInteractiveRole: The interactive calendar grid uses native table layout and row semantics. */}
          <table
            data-joinbud-date-grid
            role="grid"
            aria-labelledby={monthId}
            onKeyDown={(event) => {
              const next = navigateDay(event, shown);
              if (next) {
                event.preventDefault();
                moveCalendar(next, true);
              }
            }}
          >
            <thead>
              <tr>
                {weekdays.map(([short, full]) => (
                  <th key={short} scope="col" aria-label={full}>
                    {short}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {weekStarts.map((start) => (
                <tr key={start}>
                  {days.slice(start, start + 7).map((day, column) => {
                    if (!day) return <td key={weekdays[column][0]} />;
                    const iso = formatCalendarDate(day);
                    const allowed = isCalendarDateAvailable(day, earliest, latest);
                    const selected = iso === value;
                    const active = allowed && iso === focusedDate;
                    return (
                      // biome-ignore lint/a11y/useAriaPropsSupportedByRole: Within the table grid, this cell has an implicit gridcell role.
                      <td key={iso} aria-selected={selected}>
                        <button
                          ref={active ? activeDay : undefined}
                          data-joinbud-date-day={iso}
                          data-joinbud-date-outside={day.month !== shown.month || undefined}
                          data-joinbud-date-selected={selected || undefined}
                          type="button"
                          aria-label={fullDate.format(toCalendarDateObject(day))}
                          aria-current={iso === today ? 'date' : undefined}
                          disabled={!allowed}
                          tabIndex={active ? 0 : -1}
                          onClick={() => {
                            commit(iso);
                            closeCalendar(true);
                          }}
                        >
                          {day.day}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {/* biome-ignore-end lint/a11y/noNoninteractiveElementToInteractiveRole: The calendar grid ends here. */}
        </div>
      )}
    </div>
  );
}
