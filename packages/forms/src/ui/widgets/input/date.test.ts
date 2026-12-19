import { expect, test } from 'bun:test';
import type { DateFormat } from '../../types.js';
import {
  calendarDays,
  calendarYears,
  canShiftCalendarMonth,
  clampCalendarDate,
  formatCalendarDate,
  formatDateText,
  isCalendarDateAvailable,
  isCalendarMonthAvailable,
  maskDateEdit,
  normalizeDateFormat,
  parseCalendarDate,
  parseDateText,
  shiftCalendarDays,
  shiftCalendarMonths,
  toCalendarDateObject,
} from './calendar.js';

function date(iso: string) {
  const parsed = parseCalendarDate(iso);
  if (!parsed) throw new Error(`Invalid fixture date ${iso}`);
  return parsed;
}

test('ISO dates reject rollover and retain leap days and four-digit years', () => {
  for (const value of ['', '2024-2-09', '0000-01-01', '1900-02-29', '2024-04-31', '10000-01-01']) {
    expect(parseCalendarDate(value)).toBeUndefined();
  }
  for (const value of ['0001-01-01', '0099-04-01', '2000-02-29', '2024-02-29', '9999-12-31']) {
    expect(formatCalendarDate(date(value))).toBe(value);
  }
  expect(toCalendarDateObject(date('0099-04-01')).getUTCFullYear()).toBe(99);
});

test('day and month navigation preserve calendar boundaries', () => {
  expect(shiftCalendarDays(date('2024-02-28'), 2)).toEqual(date('2024-03-01'));
  expect(shiftCalendarDays(date('2024-03-10'), 1)).toEqual(date('2024-03-11'));
  expect(shiftCalendarMonths(date('2024-01-31'), 1)).toEqual(date('2024-02-29'));
  expect(shiftCalendarMonths(date('2023-01-31'), 1)).toEqual(date('2023-02-28'));
  expect(shiftCalendarMonths(date('2024-01-31'), -1)).toEqual(date('2023-12-31'));
  expect(shiftCalendarDays(date('0001-01-01'), -1)).toEqual(date('0001-01-01'));
  expect(shiftCalendarMonths(date('9999-12-31'), 1)).toEqual(date('9999-12-31'));
});

test('Sunday-first calendar grids have unique valid cells even at ISO year limits', () => {
  const february = calendarDays(date('2024-02-29'));
  expect(february).toHaveLength(42);
  expect(february[0]).toEqual(date('2024-01-28'));
  expect(february.at(-1)).toEqual(date('2024-03-09'));
  expect(february.filter((day) => day?.month === 2)).toHaveLength(29);

  const earliest = calendarDays(date('0001-01-01'));
  const latest = calendarDays(date('9999-12-31'));
  expect(earliest[0]).toBeNull();
  expect(latest.at(-1)).toBeNull();
  for (const grid of [earliest, latest]) {
    const values = grid.flatMap((day) => (day ? [formatCalendarDate(day)] : []));
    expect(grid).toHaveLength(42);
    expect(new Set(values).size).toBe(values.length);
  }
});

test('calendar ranges include their endpoints and constrain navigation', () => {
  const min = date('2024-02-28');
  const max = date('2024-03-02');
  expect(isCalendarDateAvailable(min, min, max)).toBe(true);
  expect(isCalendarDateAvailable(max, min, max)).toBe(true);
  expect(isCalendarDateAvailable(date('2024-02-27'), min, max)).toBe(false);
  expect(isCalendarDateAvailable(date('2024-03-03'), min, max)).toBe(false);
  expect(clampCalendarDate(date('2024-01-01'), min, max)).toEqual(min);
  expect(clampCalendarDate(date('2024-04-01'), min, max)).toEqual(max);
  expect(canShiftCalendarMonth(min, -1, min, max)).toBe(false);
  expect(canShiftCalendarMonth(min, 1, min, max)).toBe(true);
  expect(canShiftCalendarMonth(max, 1, min, max)).toBe(false);
  expect(isCalendarMonthAvailable(2024, 2, min, max)).toBe(true);
  expect(isCalendarMonthAvailable(2024, 3, min, max)).toBe(true);
  expect(isCalendarMonthAvailable(2024, 1, min, max)).toBe(false);
  expect(isCalendarMonthAvailable(2024, 4, min, max)).toBe(false);
  expect(isCalendarMonthAvailable(2025, 2, min, max)).toBe(false);
});

test('the year menu lists a bounded range and matches typed years at either ISO limit', () => {
  expect(calendarYears(2026, '')).toHaveLength(101);
  expect(calendarYears(2026, '', 2024, 2028)).toEqual([2024, 2025, 2026, 2027, 2028]);
  expect(calendarYears(2026, '2025', 2026, 2028)).toEqual([]);
  expect(calendarYears(2026, '42')[0]).toBe(42);
  expect(calendarYears(2026, '0001')).toEqual([1]);
  expect(calendarYears(2026, '9999')).toEqual([9999]);
  expect(calendarYears(2026, '202x')).toEqual([]);
});

test('configured date formats round-trip leap days in every order and separator', () => {
  const leapDay = date('2024-02-29');
  const samples: readonly [DateFormat, string][] = [
    ['YYYY-MM-DD', '2024-02-29'],
    ['YYYY/MM/DD', '2024/02/29'],
    ['YYYY.MM.DD', '2024.02.29'],
    ['DD-MM-YYYY', '29-02-2024'],
    ['DD/MM/YYYY', '29/02/2024'],
    ['DD.MM.YYYY', '29.02.2024'],
    ['MM-DD-YYYY', '02-29-2024'],
    ['MM/DD/YYYY', '02/29/2024'],
    ['MM.DD.YYYY', '02.29.2024'],
  ];
  for (const [format, text] of samples) {
    expect(normalizeDateFormat(format)).toBe(format);
    expect(formatDateText(leapDay, format)).toBe(text);
    expect(parseDateText(text, format)).toEqual(leapDay);
  }
});

test('configured date parsing applies exact widths, separators and calendar rules', () => {
  expect(parseDateText('03/04/2024', 'DD/MM/YYYY')).toEqual(date('2024-04-03'));
  expect(parseDateText('03/04/2024', 'MM/DD/YYYY')).toEqual(date('2024-03-04'));
  expect(formatDateText(date('0099-04-01'), 'DD.MM.YYYY')).toBe('01.04.0099');
  expect(parseDateText('01.04.0099', 'DD.MM.YYYY')).toEqual(date('0099-04-01'));

  for (const text of [
    '2024/02/29',
    '29/02-2024',
    '29/2/02024',
    '29/02/24',
    '29/02/2024\n',
    '29/02/1900',
    '31/04/2024',
  ]) {
    expect(parseDateText(text, 'DD/MM/YYYY')).toBeUndefined();
  }
});

test('unsupported date format values from JavaScript fall back to ISO', () => {
  const unsupported = 'YYYY/MM-DD' as DateFormat;
  expect(normalizeDateFormat()).toBe('YYYY-MM-DD');
  expect(normalizeDateFormat(unsupported)).toBe('YYYY-MM-DD');
  expect(formatDateText(date('2024-02-29'), unsupported)).toBe('2024-02-29');
  expect(parseDateText('2024-02-29', unsupported)).toEqual(date('2024-02-29'));
  expect(parseDateText('2024/02/29', unsupported)).toBeUndefined();
});

test('date masking inserts each separator when the next group begins', () => {
  let previous = '';
  const drafts = ['2', '20', '20/1', '20/12', '20/12/2', '20/12/20', '20/12/202', '20/12/2024'];
  for (const [index, data] of [...'20122024'].entries()) {
    const text = previous + data;
    const expected = drafts[index];
    const edit = {
      text,
      previous,
      start: text.length,
      end: text.length,
      inputType: 'insertText',
      data,
    };
    expect(maskDateEdit(edit, 'DD/MM/YYYY')).toEqual({
      text: expected,
      start: expected.length,
      end: expected.length,
    });
    previous = expected;
  }

  expect(
    maskDateEdit(
      { text: '20/', previous: '20', start: 3, end: 3, inputType: 'insertText', data: '/' },
      'DD/MM/YYYY',
    ),
  ).toEqual({ text: '20/', start: 3, end: 3 });
  expect(maskDateEdit({ text: '20243', previous: '2024', start: 5, end: 5 }, 'YYYY.MM.DD')).toEqual(
    { text: '2024.3', start: 6, end: 6 },
  );
});

test('date masking accepts raw or configured paste and keeps malformed edits available for validation', () => {
  for (const text of ['20122024', '20/12/2024']) {
    expect(
      maskDateEdit(
        { text, previous: '', start: text.length, end: text.length, inputType: 'insertFromPaste' },
        'DD/MM/YYYY',
      ),
    ).toEqual({ text: '20/12/2024', start: 10, end: 10 });
  }
  for (const text of [
    '20-12-2024',
    '20//12/2024',
    '2/012/2024',
    '2012/2024',
    '20/122024',
    '201220249',
  ]) {
    expect(
      maskDateEdit(
        {
          text,
          previous: '20/12/2024',
          start: text.length,
          end: text.length,
          inputType: 'insertFromPaste',
        },
        'DD/MM/YYYY',
      ),
    ).toEqual({ text, start: text.length, end: text.length });
  }

  expect(
    maskDateEdit(
      { text: '2/', previous: '2', start: 2, end: 2, inputType: 'insertText', data: '/' },
      'DD/MM/YYYY',
    ),
  ).toEqual({ text: '2/', start: 2, end: 2 });
  expect(maskDateEdit({ text: '20122024', previous: '', start: 2, end: 4 }, 'DD/MM/YYYY')).toEqual({
    text: '20/12/2024',
    start: 2,
    end: 5,
  });
});

test('date masking restores grouping after native edits and keeps delimiter affinity', () => {
  expect(
    maskDateEdit(
      { text: '209/12', previous: '20/12', start: 3, end: 3, inputType: 'insertText', data: '9' },
      'DD/MM/YYYY',
    ),
  ).toEqual({ text: '20/91/2', start: 4, end: 4 });
  expect(
    maskDateEdit(
      { text: '20//2024', previous: '20/12/2024', start: 3, end: 3, inputType: 'deleteByCut' },
      'DD/MM/YYYY',
    ),
  ).toEqual({ text: '20/20/24', start: 3, end: 3 });
  expect(
    maskDateEdit(
      { text: '20/2024', previous: '20/12/2024', start: 2, end: 2, inputType: 'deleteByCut' },
      'DD/MM/YYYY',
    ),
  ).toEqual({ text: '20/20/24', start: 2, end: 2 });
});

test('directional deletion skips the date delimiter unless it was selected', () => {
  const edit = { text: '2012/2024', previous: '20/12/2024', start: 2, end: 2 };
  expect(maskDateEdit({ ...edit, inputType: 'deleteContentBackward' }, 'DD/MM/YYYY')).toEqual({
    text: '21/22/024',
    start: 1,
    end: 1,
  });
  expect(maskDateEdit({ ...edit, inputType: 'deleteContentForward' }, 'DD/MM/YYYY')).toEqual({
    text: '20/22/024',
    start: 2,
    end: 2,
  });
  expect(
    maskDateEdit(
      { ...edit, inputType: 'deleteContentBackward', replacedSelection: true },
      'DD/MM/YYYY',
    ),
  ).toEqual({ text: '20/12/2024', start: 2, end: 2 });
  expect(
    maskDateEdit(
      { text: '20', previous: '20/', start: 2, end: 2, inputType: 'deleteContentForward' },
      'DD/MM/YYYY',
    ),
  ).toEqual({ text: '20', start: 2, end: 2 });
});
