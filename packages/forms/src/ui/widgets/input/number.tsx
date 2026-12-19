import { useMemo } from 'react';
import type { InputWidgetProps } from '../../types.js';
import { currencyFormat, numberFormat } from './decimal.js';
import { useInput } from './index.js';

export function NumberWidget(props: InputWidgetProps<number | null>) {
  const { locale, useGrouping, minimumFractionDigits, maximumFractionDigits } = props;
  const nativeFormat = useMemo(
    () => numberFormat({ locale, useGrouping, minimumFractionDigits, maximumFractionDigits }),
    [locale, useGrouping, minimumFractionDigits, maximumFractionDigits],
  );
  const control = useInput(props, props.format ?? nativeFormat, 'Enter a valid number.');
  return (
    <input
      {...control}
      className={props.className}
      data-joinbud-widget="number"
      type="text"
      inputMode="decimal"
    />
  );
}

export function CurrencyWidget(props: InputWidgetProps<string | null>) {
  const {
    locale,
    currency = 'USD',
    useGrouping,
    minimumFractionDigits,
    maximumFractionDigits,
  } = props;
  const nativeFormat = useMemo(
    () =>
      currencyFormat({
        locale,
        currency,
        useGrouping,
        minimumFractionDigits,
        maximumFractionDigits,
      }),
    [locale, currency, useGrouping, minimumFractionDigits, maximumFractionDigits],
  );
  const control = useInput(props, props.format ?? nativeFormat, 'Enter a valid currency amount.');
  return (
    <input
      {...control}
      className={props.className}
      data-joinbud-widget="currency"
      type="text"
      inputMode="decimal"
    />
  );
}
