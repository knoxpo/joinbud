import { expect, test } from 'bun:test';
import { currencyFormat, numberFormat } from './decimal.js';

test('currency display and local parsing preserve exact amounts and trailing decimals', () => {
  const amount = '-123456789012345678901234.5678900';

  for (const [locale, currency] of [
    ['en-US', 'USD'],
    ['de-DE', 'EUR'],
    ['hi-IN', 'INR'],
    ['ar-EG', 'EGP'],
  ]) {
    const codec = currencyFormat({ locale, currency });
    expect(codec.parse(codec.display(amount))).toEqual({ status: 'valid', value: amount });
    expect(codec.parse(codec.edit(amount))).toEqual({ status: 'valid', value: amount });
  }

  const dollars = currencyFormat({ locale: 'en-US', currency: 'USD' });
  expect(dollars.display('-0.01')).toBe('-$0.01');
  expect(dollars.parse('')).toEqual({ status: 'valid', value: null });
});

test('localized number drafts distinguish edit gaps from invalid values', () => {
  const format = numberFormat({ locale: 'de-DE', maximumFractionDigits: 2 });
  expect(format.parse('1.234,25')).toEqual({ status: 'valid', value: 1234.25 });
  expect(format.parse('-')).toEqual({ status: 'incomplete' });
  expect(format.parse('1,')).toEqual({ status: 'incomplete' });
  expect(format.parse('1.23,45')).toEqual({ status: 'invalid' });
  expect(format.parse('1,2.3')).toEqual({ status: 'invalid' });
  expect(format.parse('1,234')).toEqual({
    status: 'invalid',
    message: 'Enter at most 2 decimal places.',
  });
});
