// Filters of a list: one button with a menu of fields, and a tag for each filter that applies.
// What somebody chooses in the menu applies with its button, so that it is one change.
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ListFilterIcon,
  XIcon,
} from 'lucide-react';
import { type ReactNode, useId, useRef, useState } from 'react';
import { Button } from './button.tsx';
import { Checkbox } from './checkbox.tsx';
import { DateTime } from './date-time.tsx';
import type { Options } from './form-fields.tsx';
import { SearchInput } from './form-fields.tsx';
import { Popover, PopoverContent, PopoverTrigger } from './popover.tsx';

export interface FilterField {
  readonly key: string;
  readonly label: string;
  readonly icon: ReactNode;
  /** Of which somebody chooses any. A field without options is a time, with a start and an end. */
  readonly options?: Options;
}
/** The values of each field. A time has two texts such as `2026-12-23T14:30`, or an empty one. */
export type FilterValues = Readonly<Record<string, readonly string[]>>;

const pair = (option: Options[number]) =>
  typeof option === 'string' ? ([option, option] as const) : option;
const applies = (values: readonly string[] | undefined) => values?.some(Boolean) ?? false;
const sayTime = (text: string) =>
  new Date(text).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** The filter in words: how it compares, and with what. */
export function sayFilter({ label, options }: FilterField, values: readonly string[]) {
  if (options) {
    const [first = '', ...more] = values.map(
      (value) => options.map(pair).find(([key]) => key === value)?.[1] ?? value,
    );
    return more.length ? ['is one of', `${values.length} selected`] : ['is', first];
  }
  const [from = '', until = ''] = values;
  if (from && until) return ['is', `${sayTime(from)} to ${sayTime(until)}`];
  return from ? ['after', sayTime(from)] : ['before', sayTime(until || label)];
}

const two = (number: number) => String(number).padStart(2, '0');
/** The start of a day, as many days ago. */
function daysAgo(days: number) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T00:00`;
}
const spans = [
  ['Today', 0],
  ['Last 7 days', 6],
  ['Last 30 days', 29],
] as const;

function TimeStep({
  values,
  onChange,
}: {
  values: readonly string[];
  onChange: (values: readonly string[]) => void;
}) {
  const [from = '', until = ''] = values;
  return (
    <div className="flex flex-col gap-4 p-3">
      <div className="flex flex-wrap gap-1">
        {spans.map(([name, days]) => (
          <Button
            key={name}
            variant={from === daysAgo(days) && !until ? 'default' : 'outline'}
            size="sm"
            onClick={() => onChange([daysAgo(days), ''])}
          >
            {name}
          </Button>
        ))}
      </div>
      <DateTime label="From" value={from} onChange={(next) => onChange([next, until])} />
      <DateTime label="Until" value={until} onChange={(next) => onChange([from, next])} />
    </div>
  );
}

function OptionsStep({
  field,
  values,
  onChange,
}: {
  field: FilterField;
  values: readonly string[];
  onChange: (values: readonly string[]) => void;
}) {
  const id = useId();
  const [find, setFind] = useState('');
  const options = (field.options ?? []).map(pair);
  // A value from an address may not be there any more. It stays until somebody takes it away.
  const all = [
    ...values
      .filter((value) => !options.some(([key]) => key === value))
      .map((one) => [one, one] as const),
    ...options,
  ];
  const shown = all.filter(([, name]) => name.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <>
      {all.length > 7 && (
        <SearchInput
          label={`Find in ${field.label.toLowerCase()}`}
          className="border-b p-2"
          value={find}
          onChange={setFind}
        />
      )}
      <fieldset className="min-h-0 overflow-y-auto overscroll-contain p-1">
        <legend className="sr-only">{field.label}</legend>
        {shown.map(([value, name], i) => (
          <label
            key={value}
            htmlFor={`${id}-${i}`}
            className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-accent"
          >
            <Checkbox
              id={`${id}-${i}`}
              checked={values.includes(value)}
              onCheckedChange={(on) =>
                onChange(on ? [...values, value] : values.filter((one) => one !== value))
              }
            />
            <span className="min-w-0 truncate">{name}</span>
          </label>
        ))}
        {shown.length === 0 && (
          <p className="px-2 py-3 text-muted-foreground">
            {all.length ? 'Nothing matches.' : 'There is nothing to choose from yet.'}
          </p>
        )}
      </fieldset>
    </>
  );
}

export function Filters({
  fields,
  values,
  onChange,
  children,
}: {
  fields: readonly FilterField[];
  values: FilterValues;
  onChange: (values: FilterValues) => void;
  /** What stands before the button, such as a search. */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(values);
  const [step, setStep] = useState<string>();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const active = fields.filter(({ key }) => applies(values[key]));
  const field = fields.find(({ key }) => key === step);
  const start = (key?: string) => {
    setDraft(values);
    setStep(key);
    setOpen(true);
  };
  const go = (key?: string) => {
    setStep(key);
    // The button that had the focus is gone.
    popup.current?.focus();
  };
  /** Only what says something, so that nothing chosen is the same as no filter. */
  const apply = (next: FilterValues) =>
    onChange(Object.fromEntries(Object.entries(next).filter(([, list]) => applies(list))));
  const without = (key: string) => {
    apply({ ...values, [key]: [] });
    trigger.current?.focus();
  };
  return (
    <div className="flex flex-col gap-3">
      <search className="flex flex-wrap items-center gap-2">
        {children}
        <Popover
          open={open}
          onOpenChange={(next, details) => {
            if (!next && details.reason === 'escape-key' && step !== undefined) {
              details.cancel();
              return go();
            }
            if (next) start();
            else setOpen(false);
          }}
        >
          <PopoverTrigger ref={trigger} render={<Button variant="outline" />}>
            <ListFilterIcon className="text-muted-foreground" />
            Filters
            {active.length > 0 && (
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[0.625rem] font-semibold text-primary-foreground tabular-nums">
                {active.length}
                <span className="sr-only"> applied</span>
              </span>
            )}
            <ChevronDownIcon className="size-3.5 text-muted-foreground" />
          </PopoverTrigger>
          <PopoverContent
            ref={popup}
            align="start"
            aria-label="Filters"
            tabIndex={-1}
            initialFocus={popup}
            className="max-h-[min(28rem,var(--available-height))] w-80 overflow-hidden"
          >
            <header className="flex min-h-11 items-center gap-1 border-b px-2 py-1.5">
              {field ? (
                <Button variant="ghost" size="sm" onClick={() => go()}>
                  <ChevronLeftIcon />
                  <span className="sr-only">All filters: </span>
                  {field.label}
                </Button>
              ) : (
                <p className="px-2 font-medium">Filters</p>
              )}
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto text-muted-foreground"
                disabled={!(field ? applies(draft[field.key]) : Object.values(draft).some(applies))}
                onClick={() => setDraft(field ? { ...draft, [field.key]: [] } : {})}
              >
                Clear
              </Button>
            </header>
            {!field && (
              <ul className="min-h-0 overflow-y-auto p-1">
                {fields.map(({ key, label, icon, options }) => {
                  const chosen = draft[key] ?? [];
                  return (
                    <li key={key}>
                      <button
                        type="button"
                        className="flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-left outline-none hover:bg-accent focus-visible:bg-accent [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground"
                        onClick={() => go(key)}
                      >
                        {icon}
                        {label}
                        <span className="ml-auto text-xs text-muted-foreground">
                          {applies(chosen) && (options ? `${chosen.length} selected` : 'set')}
                        </span>
                        <ChevronRightIcon />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {field &&
              (field.options ? (
                <OptionsStep
                  key={field.key}
                  field={field}
                  values={draft[field.key] ?? []}
                  onChange={(next) => setDraft({ ...draft, [field.key]: next })}
                />
              ) : (
                <TimeStep
                  values={draft[field.key] ?? []}
                  onChange={(next) => setDraft({ ...draft, [field.key]: next })}
                />
              ))}
            <footer className="mt-auto flex justify-end gap-2 border-t p-2">
              <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  apply(draft);
                  setOpen(false);
                }}
              >
                Apply
              </Button>
            </footer>
          </PopoverContent>
        </Popover>
      </search>
      {active.length > 0 && (
        <ul aria-label="Applied filters" className="flex flex-wrap items-center gap-2 text-sm">
          {active.map((one) => {
            const [how, what] = sayFilter(one, values[one.key] ?? []);
            return (
              <li
                key={one.key}
                className="flex h-8 max-w-full items-stretch divide-x overflow-hidden rounded-lg border bg-card"
              >
                <span className="flex shrink-0 items-center gap-1.5 px-2.5 font-medium [&>svg]:size-3.5 [&>svg]:text-muted-foreground">
                  {one.icon}
                  {one.label}
                </span>
                <span className="flex shrink-0 items-center px-2.5 text-muted-foreground max-sm:hidden">
                  {how}
                </span>
                <button
                  type="button"
                  className="min-w-0 cursor-pointer truncate px-2.5 outline-none hover:bg-accent focus-visible:bg-accent"
                  onClick={() => start(one.key)}
                >
                  <span className="sr-only">Change: </span>
                  {what}
                </button>
                <button
                  type="button"
                  aria-label={`Remove the filter ${one.label}`}
                  className="shrink-0 cursor-pointer px-2 text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent"
                  onClick={() => without(one.key)}
                >
                  <XIcon className="size-3.5" />
                </button>
              </li>
            );
          })}
          <li>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                onChange({});
                trigger.current?.focus();
              }}
            >
              Clear all
            </Button>
          </li>
        </ul>
      )}
    </div>
  );
}
