// A date with a time: a button that shows it, and a calendar with a time below in a popover.
import type { FormNode } from '@joinbud/forms';
import { useField } from '@joinbud/forms/react';
import { CalendarIcon } from 'lucide-react';
import { type ComponentProps, useId, useRef, useState } from 'react';
import { cn } from '../lib/utils.ts';
import { Button } from './button.tsx';
import { Calendar } from './calendar.tsx';
import { LabelledField } from './form-fields.tsx';
import { Input } from './input.tsx';
import { Popover, PopoverContent, PopoverTrigger } from './popover.tsx';

const two = (number: number) => String(number).padStart(2, '0');
const dayText = (date: Date) =>
  `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;

/** The next full hour for today, and the start of any other day. */
function firstTime(day: string) {
  const now = new Date();
  if (day !== dayText(now)) return '00:00';
  return now.getHours() === 23 ? '23:59' : `${two(now.getHours() + 1)}:00`;
}

/** The first day of the week where this person lives, as far as the browser knows. */
export function firstWeekday() {
  const locale: Intl.Locale & { getWeekInfo?(): { firstDay: number } } = new Intl.Locale(
    navigator.language,
  );
  return ((locale.getWeekInfo?.().firstDay ?? 1) % 7) as 0 | 1 | 2 | 3 | 4 | 5 | 6;
}

type Frame = Omit<ComponentProps<typeof LabelledField>, 'id' | 'children'>;

/** Its value is text such as `2026-12-23T14:30` in the time zone of the browser, or empty. */
export function DateTime({
  id: given,
  value: controlled,
  onChange,
  name,
  required,
  disabled,
  onBlur,
  'aria-describedby': describedBy,
  'aria-invalid': invalid,
  ...frame
}: Frame &
  Pick<ComponentProps<'button'>, 'aria-describedby' | 'aria-invalid' | 'disabled' | 'onBlur'> & {
    id?: string;
    /** Without it, the component keeps the value itself. */
    value?: string;
    onChange?: (value: string) => void;
    /** Name in the data of a native form. */
    name?: string;
    required?: boolean;
  }) {
  const own = useId();
  const id = given ?? own;
  const [kept, setKept] = useState('');
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const value = controlled ?? kept;
  const change = (next: string) => {
    setKept(next);
    onChange?.(next);
  };
  const [day = '', time = ''] = value.split('T');
  const date = value ? new Date(value) : undefined;
  // Seconds only where they matter.
  const clock = time.endsWith(':00') && time.length > 5 ? time.slice(0, 5) : time;
  const shown = date?.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: clock.length > 5 ? 'medium' : 'short',
  });
  return (
    <LabelledField id={id} {...frame}>
      <Popover open={open} onOpenChange={setOpen}>
        <div className="relative">
          <PopoverTrigger
            ref={trigger}
            id={id}
            disabled={disabled}
            onBlur={onBlur}
            aria-label={shown ? `${frame.label}: ${shown}` : frame.label}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            render={
              <Button
                variant="outline"
                className="w-full justify-between border-input font-normal dark:bg-background"
              />
            }
          >
            <span className={cn('truncate', !shown && 'text-muted-foreground')}>
              {shown ?? 'Choose a date'}
            </span>
            <CalendarIcon className="text-muted-foreground" />
          </PopoverTrigger>
          {name !== undefined && (
            // For the data of the form, and for the browser to point at when a date is missing.
            <input
              aria-hidden
              tabIndex={-1}
              className="pointer-events-none absolute inset-x-0 bottom-0 h-px opacity-0"
              name={name}
              required={required}
              value={value}
              onChange={() => undefined}
              onFocus={() => trigger.current?.focus()}
            />
          )}
        </div>
        <PopoverContent
          ref={popup}
          align="start"
          className="w-auto"
          aria-label={frame.label}
          // The chosen day, or today.
          initialFocus={() => popup.current?.querySelector<HTMLElement>('td [tabindex="0"]')}
        >
          <Calendar
            mode="single"
            className="[--cell-size:--spacing(8)]"
            weekStartsOn={firstWeekday()}
            selected={date}
            defaultMonth={date}
            onSelect={(_, chosen) => {
              const next = dayText(chosen);
              change(`${next}T${time || firstTime(next)}`);
            }}
          />
          <div className="flex items-end gap-2 border-t p-3">
            <LabelledField id={`${id}-time`} label="Time" className="flex-1">
              <Input
                id={`${id}-time`}
                type="time"
                step={clock.length > 5 ? 1 : 60}
                disabled={!value}
                className="appearance-none tabular-nums [&::-webkit-calendar-picker-indicator]:hidden"
                value={clock}
                onChange={(event) => {
                  if (event.target.value) change(`${day}T${event.target.value}`);
                }}
              />
            </LabelledField>
            {value && !required && (
              <Button
                variant="ghost"
                onClick={() => {
                  change('');
                  setOpen(false);
                }}
              >
                Clear
              </Button>
            )}
            <Button onClick={() => setOpen(false)}>Done</Button>
          </div>
        </PopoverContent>
      </Popover>
    </LabelledField>
  );
}

/** {@link DateTime} for a form of `@joinbud/forms`. */
export function DateTimeField({ node, ...frame }: Frame & { node: FormNode<string> }) {
  const { control, errorId, messages, value, write } = useField(node);
  return (
    <DateTime
      {...frame}
      id={control.id}
      errorId={errorId}
      error={messages.join(' ') || undefined}
      value={value}
      onChange={write}
      disabled={control.disabled}
      onBlur={control.onBlur}
      aria-invalid={control['aria-invalid']}
      aria-describedby={control['aria-describedby']}
    />
  );
}

/** A time of day such as `18:30`, for a form of `@joinbud/forms`. */
export function TimeField({ node, ...frame }: Frame & { node: FormNode<string> }) {
  const { control, errorId, messages, value, write } = useField(node);
  return (
    <LabelledField
      {...frame}
      id={control.id}
      errorId={errorId}
      error={messages.join(' ') || undefined}
    >
      <Input
        id={control.id}
        type="time"
        className="appearance-none tabular-nums [&::-webkit-calendar-picker-indicator]:hidden"
        disabled={control.disabled}
        aria-invalid={control['aria-invalid']}
        aria-describedby={control['aria-describedby']}
        value={value}
        onBlur={control.onBlur}
        onChange={(event) => write(event.target.value)}
      />
    </LabelledField>
  );
}
