import { array, field, form, group, type OptionDataOf } from '@joinbud/forms';
import { type FieldBinding, useField } from '@joinbud/forms/react';

interface Address {
  city: string;
}
interface Invoice {
  lines: number[];
  address: Address;
}
type InvoiceAlias = Pick<Invoice, 'lines' | 'address'>;
const structure = group({
  lines: array(field<number>()),
  address: group({ city: field<string>() }),
});
const useInterface = form({
  structure,
  initialValue: (): Invoice => ({ lines: [], address: { city: '' } }),
});
const useAlias = form({
  structure,
  initialValue: (): InvoiceAlias => ({ lines: [], address: { city: '' } }),
});
const model: Invoice = useAlias.value();
const aliased: InvoiceAlias = useInterface.value();
void [model, aliased];
// @ts-expect-error The number array rejects string insertions.
useInterface.fields.lines.append('text');
// @ts-expect-error Nested partial patches retain the field type.
useAlias.patchValue({ address: { city: 4 } });
// @ts-expect-error A custom output type requires a compatible transformation schema.
form<typeof structure, number>({ structure, initialValue: () => aliased });

interface CurrencyChoice {
  region: string;
}
const currency = field<'INR' | 'USD', CurrencyChoice>({
  ui: {
    kind: 'select',
    vlookup: true,
    options: {
      load: ({ query, signal }) => [
        {
          value: 'INR',
          label: `${query}${signal.aborted}`,
          data: { region: 'Asia' },
        },
      ],
      resolveSelected: (ids, { signal }) =>
        ids.map((value) => ({
          value,
          label: `${value}${signal.aborted}`,
          data: { region: 'Asia' },
        })),
    },
  },
});
const amounts = form({
  structure: group({
    currency,
    price: field<string | null>({ ui: { kind: 'currency', currency: 'USD' } }),
  }),
  initialValue: () => ({ currency: 'INR' as const, price: null }),
});
function useCurrency(): FieldBinding<'INR' | 'USD', OptionDataOf<typeof currency>> {
  return useField(amounts.fields.currency);
}
void useCurrency;

field<'INR' | 'USD', CurrencyChoice>({
  ui: {
    kind: 'select',
    options: async ({ query, signal }) =>
      signal.aborted
        ? []
        : [{ value: 'INR', label: query.toUpperCase(), data: { region: 'Asia' } }],
  },
});
field<Record<string, string>>({
  ui: {
    kind: 'matrix',
    axes: ({ signal }) => ({
      rows: signal.aborted ? [] : [{ value: 'asia', label: 'Asia' }],
      columns: [{ value: 'inr', label: 'INR' }],
    }),
  },
});
field<string>({ ui: { kind: 'select', vlookup: true, options: [{ value: 'INR', label: 'INR' }] } });
field<string>({
  // @ts-expect-error A direct search callback alone cannot resolve saved VLOOKUP selections.
  ui: { kind: 'select', vlookup: true, options: () => [] },
});
field<string[]>({
  // @ts-expect-error A remote VLOOKUP provider must declare a selected-option resolver.
  ui: { kind: 'multiSelect', vlookup: true, options: { load: () => [] } },
});
// @ts-expect-error A closed string domain uses compatible choices, not free text.
field<'INR' | 'USD'>({ ui: { kind: 'textarea' } });
field<string>({ ui: { kind: 'date', dateFormat: 'DD/MM/YYYY', min: '2024-02-01' } });
// @ts-expect-error Date fields use one separator and a four-digit year.
field<string>({ ui: { kind: 'date', dateFormat: 'DD.MM/YYYY' } });
// @ts-expect-error Choice values must belong to the field's accepted IDs.
field<'INR' | 'USD'>({ ui: { kind: 'select', options: [{ value: 'EUR', label: 'Euro' }] } });
// @ts-expect-error A numeric input must accept an empty value.
field<number>({ ui: { kind: 'number' } });
// @ts-expect-error A single-choice matrix cannot write arrays of answers.
field<Record<string, string[]>>({ ui: { kind: 'matrix', axes: { rows: [], columns: [] } } });
// @ts-expect-error Positional aliases retain the element's editable type.
useInterface.fields.lines.addAt(0, 'text');
