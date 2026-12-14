import { onActivate, onDispose, service } from '@joinbud/di';
import { array, field, form, group, type ValueOf } from '@joinbud/forms';

export const line = group({ item: field<string>(), quantity: field<number | null>() });
const structure = group({
  customer: field<string>(),
  lines: array(line),
  due: field<string>(),
  paid: field<boolean>(),
  delivery: field<string>(),
  currency: field<string>(),
  tags: field<string[]>(),
  attachments: field<File[]>(),
});
type Invoice = ValueOf<typeof structure>;
export const invoice = service(
  () => {
    const document = form<typeof structure, Invoice>({
      structure,
      initialValue: (): Invoice => ({
        customer: '',
        lines: [{ item: 'Consulting', quantity: 2 }],
        due: '',
        paid: false,
        currency: 'INR',
        delivery: 'email',
        tags: [],
        attachments: [],
      }),
      schema: {
        '~standard': {
          version: 1,
          vendor: 'invoice-fixture',
          validate(input) {
            const data = input as Invoice;
            const issues: { path: (string | number)[]; message: string }[] = [];
            if (!data.customer.trim())
              issues.push({ path: ['customer'], message: 'Enter a customer name' });
            data.lines.forEach((row, i) => {
              if (row.quantity === null || row.quantity <= 0)
                issues.push({
                  path: ['lines', i, 'quantity'],
                  message: 'Enter a positive quantity',
                });
            });
            return issues.length ? { issues } : { value: data };
          },
        },
      },
    });
    onActivate(() => {
      document.activate();
      return () => document.deactivate();
    });
    onDispose(() => document.dispose());
    return document;
  },
  { name: 'Invoice draft', providedIn: null },
);
