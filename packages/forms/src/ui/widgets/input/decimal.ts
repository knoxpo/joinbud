interface DecimalOptions {
  locale?: string;
  currency?: string;
  useGrouping?: boolean;
  minimumFractionDigits?: number;
  maximumFractionDigits?: number;
}

type Result<T> =
  | { status: 'valid'; value: T }
  | { status: 'incomplete' | 'invalid'; message?: string };

const bidiMarks = /[\u061c\u200e\u200f\u2066-\u2069]/gu;

function localeParts(options: DecimalOptions) {
  const { locale, currency } = options;
  const notation = currency ? { style: 'currency' as const, currency } : {};
  const symbols = new Intl.NumberFormat(locale, {
    ...notation,
    useGrouping: true,
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).formatToParts(-123456789.5);
  const part = (type: Intl.NumberFormatPartTypes) =>
    symbols.find((symbol) => symbol.type === type)?.value;
  const digitFormat = new Intl.NumberFormat(locale, { useGrouping: false });
  return {
    decimal: part('decimal') ?? '.',
    group: part('group'),
    minus: part('minusSign') ?? '-',
    unit: part('currency'),
    digits: Array.from({ length: 10 }, (_, i) => digitFormat.format(i)),
  };
}

function parseDecimal(
  text: string,
  options: DecimalOptions,
  { decimal, group, minus, unit, digits }: ReturnType<typeof localeParts>,
): Result<string | null> {
  if (text.trim() === '') return { status: 'valid', value: null };

  let textValue = text.replace(bidiMarks, '').trim();
  if (minus !== '-') textValue = textValue.replaceAll(minus, '-');
  if (unit) {
    if (textValue.startsWith(unit)) textValue = textValue.slice(unit.length).trimStart();
    else if (textValue.startsWith(`-${unit}`))
      textValue = `-${textValue.slice(unit.length + 1).trimStart()}`;
    else if (textValue.endsWith(unit)) textValue = textValue.slice(0, -unit.length).trimEnd();
  }
  digits.forEach((digit, index) => {
    if (digit !== String(index)) textValue = textValue.replaceAll(digit, String(index));
  });

  const [integer, fraction, ...rest] = textValue.split(decimal);
  if (rest.length || (fraction !== undefined && !/^\d*$/.test(fraction)))
    return { status: 'invalid' };

  const negative = integer.startsWith('-');
  const signed = negative || integer.startsWith('+');
  let whole = signed ? integer.slice(1) : integer;
  if (group && !group.trim()) whole = whole.replace(/\s/gu, group);
  if (group && whole.includes(group)) {
    const onlyDigits = whole.replaceAll(group, '');
    if (!/^\d+$/.test(onlyDigits)) return { status: 'invalid' };
    const grouped = new Intl.NumberFormat(options.locale, {
      useGrouping: true,
      maximumFractionDigits: 0,
      numberingSystem: 'latn',
    }).formatToParts(BigInt(onlyDigits));
    const expected = grouped.map((part) => (part.type === 'group' ? group : part.value)).join('');
    if (whole !== expected) return { status: 'invalid' };
    whole = onlyDigits;
  }
  if (!/^\d*$/.test(whole)) return { status: 'invalid' };
  if ((!whole && !fraction) || fraction === '') return { status: 'incomplete' };
  if (
    options.maximumFractionDigits !== undefined &&
    fraction &&
    fraction.length > options.maximumFractionDigits
  ) {
    return {
      status: 'invalid',
      message: `Enter at most ${options.maximumFractionDigits} decimal places.`,
    };
  }
  const magnitude = whole.replace(/^0+(?=\d)/, '') || '0';
  return {
    status: 'valid',
    value: `${negative ? '-' : ''}${magnitude}${fraction ? `.${fraction}` : ''}`,
  };
}

function editableDecimal(
  value: string,
  { decimal, minus, digits }: ReturnType<typeof localeParts>,
): string {
  return value
    .replace('.', decimal)
    .replace('-', minus)
    .replace(/\d/g, (digit) => digits[Number(digit)]);
}

export function numberFormat(options: DecimalOptions) {
  const symbols = localeParts(options);
  const formatted = new Intl.NumberFormat(options.locale, {
    useGrouping: options.useGrouping,
    minimumFractionDigits: options.minimumFractionDigits,
    maximumFractionDigits: options.maximumFractionDigits ?? 20,
  });
  const editFormat = new Intl.NumberFormat(options.locale, {
    useGrouping: false,
    maximumSignificantDigits: 21,
  });

  return {
    display: (value: number | null) => (value === null ? '' : formatted.format(value)),
    edit: (value: number | null) => (value === null ? '' : editFormat.format(value)),
    parse(text: string): Result<number | null> {
      const result = parseDecimal(text, options, symbols);
      if (result.status !== 'valid') return result;
      if (result.value === null) return { status: 'valid', value: null };
      const value = Number(result.value);
      return Number.isFinite(value) ? { status: 'valid', value } : { status: 'invalid' };
    },
  };
}

export function currencyFormat(options: DecimalOptions & { currency: string }) {
  const { locale, currency, useGrouping } = options;
  const symbols = localeParts(options);
  const { decimal, digits } = symbols;
  const currencyOptions = { style: 'currency' as const, currency, useGrouping };
  const wholeCurrency = new Intl.NumberFormat(locale, {
    ...currencyOptions,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
  const { minimumFractionDigits } = new Intl.NumberFormat(locale, {
    ...currencyOptions,
    minimumFractionDigits: options.minimumFractionDigits,
    maximumFractionDigits: options.maximumFractionDigits,
  }).resolvedOptions();

  return {
    edit: (value: string | null) => (value === null ? '' : editableDecimal(value, symbols)),
    parse: (text: string) => parseDecimal(text, options, symbols),
    display(value: string | null) {
      if (value === null) return '';
      const match = /^(-?\d+)(?:\.(\d+))?$/.exec(value);
      if (!match) return value;

      const whole = BigInt(match[1]);
      const parts = wholeCurrency.formatToParts(whole === 0n && value[0] === '-' ? -0 : whole);
      const fraction = (match[2] ?? '').padEnd(minimumFractionDigits ?? 0, '0');
      if (!fraction) return parts.map(({ value }) => value).join('');

      const fractionText = fraction.replace(/\d/g, (digit) => digits[Number(digit)]);
      const integerEnd = parts.findLastIndex(({ type }) => type === 'integer');
      return parts
        .map(({ value }, index) =>
          index === integerEnd ? `${value}${decimal}${fractionText}` : value,
        )
        .join('');
    },
  };
}
