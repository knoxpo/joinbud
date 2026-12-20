import { array, field, form, group } from '@joinbud/forms';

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
