import type { DateFormat } from '../../types.js';

export interface CalendarDate {
  year: number;
  month: number;
  day: number;
}

const firstDate: CalendarDate = { year: 1, month: 1, day: 1 };
const lastDate: CalendarDate = { year: 9999, month: 12, day: 31 };
const dateFormats = new Set<DateFormat>([
  'YYYY-MM-DD',
  'YYYY/MM/DD',
  'YYYY.MM.DD',
  'DD-MM-YYYY',
  'DD/MM/YYYY',
  'DD.MM.YYYY',
  'MM-DD-YYYY',
  'MM/DD/YYYY',
  'MM.DD.YYYY',
]);

function daysInMonth(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

export function parseCalendarDate(value: string): CalendarDate | undefined {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!parts) return undefined;
  const year = Number(parts[1]);
  const month = Number(parts[2]);
  const day = Number(parts[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month))
    return undefined;
  return { year, month, day };
}

export function formatCalendarDate({ year, month, day }: CalendarDate): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function normalizeDateFormat(format?: DateFormat): DateFormat {
  return format !== undefined && dateFormats.has(format) ? format : 'YYYY-MM-DD';
}

export function formatDateText(date: CalendarDate, format: DateFormat): string {
  const [year, month, day] = formatCalendarDate(date).split('-');
  return normalizeDateFormat(format).replace('YYYY', year).replace('MM', month).replace('DD', day);
}

export function parseDateText(text: string, format: DateFormat): CalendarDate | undefined {
  if (text.length !== 10) return undefined;
  const pattern = normalizeDateFormat(format);
  const yearFirst = pattern.startsWith('YYYY');
  const separator = pattern[yearFirst ? 4 : 2];
  const parts = text.split(separator);
  if (parts.length !== 3) return undefined;
  const [first, second, third] = parts;
  if (yearFirst) return parseCalendarDate(`${first}-${second}-${third}`);
  const [month, day] = pattern.startsWith('MM') ? [first, second] : [second, first];
  return parseCalendarDate(`${third}-${month}-${day}`);
}

interface DateEdit {
  text: string;
  previous: string;
  start: number;
  end: number;
  inputType?: string;
  data?: string | null;
  replacedSelection?: boolean;
}

function movesExistingSeparators(edit: DateEdit): boolean {
  const { text, previous, start, end, inputType, data } = edit;
  if (start !== end) return false;
  let prefixEnd = start;
  if (inputType === 'insertText') {
    const inserted = text.charAt(start - 1);
    if (!inserted || /\D/.test(inserted) || (data != null && data !== inserted)) return false;
    prefixEnd--;
  } else if (!inputType?.startsWith('delete') || text.length >= previous.length) {
    return false;
  }

  const prefix = text.slice(0, prefixEnd);
  const suffix = text.slice(start);
  return (
    previous.length >= prefix.length + suffix.length &&
    previous.startsWith(prefix) &&
    previous.endsWith(suffix)
  );
}

function dateCaretOffset(
  text: string,
  separator: string,
  digitsBefore: number,
  afterSeparator = false,
): number {
  let offset = 0;
  while (offset < text.length && digitsBefore > 0) {
    if (text[offset] !== separator) digitsBefore--;
    offset++;
  }
  return afterSeparator && text[offset] === separator ? offset + 1 : offset;
}

/** Group numeric date input and preserve the edited selection's position between digits. */
export function maskDateEdit(
  edit: DateEdit,
  format: DateFormat,
): { text: string; start: number; end: number } {
  const { text, previous, start, end, inputType } = edit;
  const original = { text, start, end };
  const pattern = normalizeDateFormat(format);
  const first = pattern.startsWith('YYYY') ? 4 : 2;
  const second = first + 2;
  const separator = pattern[first];
  const digits = text.replaceAll(separator, '');
  if (digits.length > 8 || /\D/.test(digits)) return original;

  function group(digits: string, trailing = false) {
    const groups = [digits.slice(0, first), digits.slice(first, second), digits.slice(second)];
    const formatted = groups.filter(Boolean).join(separator);
    return trailing && (digits.length === first || digits.length === second)
      ? formatted + separator
      : formatted;
  }

  const masked = group(digits, text.endsWith(separator));
  const oldDigits = previous.replaceAll(separator, '');
  const previousCanonical =
    oldDigits.length <= 8 &&
    !/\D/.test(oldDigits) &&
    previous === group(oldDigits, previous.endsWith(separator));

  const backward = inputType === 'deleteContentBackward';
  if (
    previousCanonical &&
    start === end &&
    !edit.replacedSelection &&
    (backward || inputType === 'deleteContentForward') &&
    previous[start] === separator &&
    text === previous.slice(0, start) + previous.slice(start + 1)
  ) {
    // A native directional delete removed only the separator. Continue in that direction.
    const digit = text.slice(0, start).replaceAll(separator, '').length - Number(backward);
    if (digit < 0 || digit >= digits.length) return original;
    const shortened = group(digits.slice(0, digit) + digits.slice(digit + 1));
    const caret = dateCaretOffset(shortened, separator, digit);
    return { text: shortened, start: caret, end: caret };
  }

  if (text === masked || (text !== digits && !(previousCanonical && movesExistingSeparators(edit))))
    return original;

  function translate(offset: number) {
    const prefix = text.slice(0, offset);
    return dateCaretOffset(
      masked,
      separator,
      prefix.replaceAll(separator, '').length,
      prefix.endsWith(separator),
    );
  }
  return { text: masked, start: translate(start), end: translate(end) };
}

export function toCalendarDateObject({ year, month, day }: CalendarDate): Date {
  const date = new Date(0);
  // setUTCFullYear treats years 0001–0099 literally.
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

function fromCalendarDateObject(date: Date): CalendarDate {
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

export function localToday(): CalendarDate {
  const today = new Date();
  return { year: today.getFullYear(), month: today.getMonth() + 1, day: today.getDate() };
}

export function calendarWeekday(date: CalendarDate): number {
  return toCalendarDateObject(date).getUTCDay();
}

function dateOrder(date: CalendarDate): number {
  return date.year * 10000 + date.month * 100 + date.day;
}

export function clampCalendarDate(
  date: CalendarDate,
  min = firstDate,
  max = lastDate,
): CalendarDate {
  if (dateOrder(min) > dateOrder(max)) return date;
  if (dateOrder(date) < dateOrder(min)) return min;
  if (dateOrder(date) > dateOrder(max)) return max;
  return date;
}

export function isCalendarDateAvailable(
  date: CalendarDate,
  min = firstDate,
  max = lastDate,
): boolean {
  const order = dateOrder(date);
  return order >= dateOrder(min) && order <= dateOrder(max);
}

export function shiftCalendarDays(date: CalendarDate, distance: number): CalendarDate {
  const value = toCalendarDateObject(date);
  value.setUTCDate(value.getUTCDate() + distance);
  return clampCalendarDate(fromCalendarDateObject(value));
}

function monthOrder({ year, month }: Pick<CalendarDate, 'year' | 'month'>): number {
  return (year - 1) * 12 + (month - 1);
}

function monthInRange(slot: number, min: CalendarDate, max: CalendarDate): boolean {
  return slot >= monthOrder(min) && slot <= monthOrder(max) && dateOrder(min) <= dateOrder(max);
}

export function isCalendarMonthAvailable(
  year: number,
  month: number,
  min = firstDate,
  max = lastDate,
): boolean {
  return monthInRange(monthOrder({ year, month }), min, max);
}

export function calendarYears(year: number, query: string, min = 1, max = 9999): number[] {
  const term = query.trim();
  if (term && !/^\d{1,4}$/.test(term)) return [];

  const pageSize = 101;
  const first = term
    ? Math.max(min, Number(term.padEnd(4, '0')))
    : Math.max(min, Math.min(year - Math.floor(pageSize / 2), max - pageSize + 1));
  const last = Math.min(max, first + pageSize - 1, term ? Number(term.padEnd(4, '9')) : max);
  const years = Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => first + index);
  const exact = Number(term);
  if (term && exact >= min && exact <= max && !years.includes(exact)) years.unshift(exact);
  return years;
}

export function shiftCalendarMonths(date: CalendarDate, distance: number): CalendarDate {
  const slot = monthOrder(date) + distance;
  if (slot < 0) return firstDate;
  if (slot > monthOrder(lastDate)) return lastDate;
  const year = Math.floor(slot / 12) + 1;
  const month = (slot % 12) + 1;
  return { year, month, day: Math.min(date.day, daysInMonth(year, month)) };
}

export function canShiftCalendarMonth(
  date: CalendarDate,
  direction: -1 | 1,
  min = firstDate,
  max = lastDate,
): boolean {
  return monthInRange(monthOrder(date) + direction, min, max);
}

export function calendarDays(month: CalendarDate): (CalendarDate | null)[] {
  const day = toCalendarDateObject({ ...month, day: 1 });
  day.setUTCDate(1 - day.getUTCDay());
  return Array.from({ length: 42 }, () => {
    const value = fromCalendarDateObject(day);
    day.setUTCDate(day.getUTCDate() + 1);
    return isCalendarDateAvailable(value) ? value : null;
  });
}
