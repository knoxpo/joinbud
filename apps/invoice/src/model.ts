import { onActivate, onDispose, service } from '@joinbud/di';
import { array, field, form, group, subform, type ValueOf, validateWith } from '@joinbud/forms';

export const adjustment = group({
  reason: field<string>({ ui: { kind: 'text', label: 'Reason' } }),
});
export const line = group({
  item: field<string>({ ui: { kind: 'text', label: 'Item' } }),
  quantity: validateWith(field<number | null>({ ui: { kind: 'number', label: 'Quantity' } }), {
    '~standard': {
      version: 1,
      vendor: 'invoice-fixture',
      validate(value) {
        return typeof value === 'number' && Number.isFinite(value) && value > 0
          ? { value }
          : { issues: [{ message: 'Enter a positive quantity' }] };
      },
    },
  }),
  adjustments: array(subform(adjustment)),
});

export const createAdjustment = (): ValueOf<typeof adjustment> => ({ reason: '' });
export const createLine = (): ValueOf<typeof line> => ({
  item: '',
  quantity: null,
  adjustments: [],
});

const structure = group({
  customer: field<string>({ ui: { kind: 'text', label: 'Customer' } }),
  lines: array(subform(line)),
  due: field<string>({ ui: { kind: 'date', label: 'Due date', dateFormat: 'DD/MM/YYYY' } }),
  paid: field<boolean>({ ui: { kind: 'checkbox', label: 'Paid' } }),
  delivery: field<string>({
    ui: {
      kind: 'radio',
      label: 'Delivery',
      options: [
        { value: 'email', label: 'Email' },
        { value: 'post', label: 'Post' },
      ],
    },
  }),
  currency: field<string>({
    ui: {
      kind: 'select',
      label: 'Currency',
      options: [
        { value: 'INR', label: 'Indian rupee' },
        { value: 'USD', label: 'US dollar' },
      ],
    },
  }),
  tags: field<string[]>({
    ui: {
      kind: 'multiSelect',
      label: 'Tags',
      placeholder: 'Choose tags',
      options: [
        { value: 'Priority', label: 'Priority' },
        { value: 'Client', label: 'Client' },
      ],
    },
  }),
  attachments: field<File[]>({ ui: { kind: 'file', label: 'Attachments', multiple: true } }),
});
export type Invoice = ValueOf<typeof structure>;
export const invoice = service(
  () => {
    const document = form<typeof structure, Invoice>({
      structure,
      initialValue: (): Invoice => ({
        customer: '',
        lines: [
          { item: 'Consulting', quantity: 2, adjustments: [] },
          {
            item: 'Site materials',
            quantity: 3,
            adjustments: [{ reason: 'Deliver to the loading bay' }],
          },
        ],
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
            return data.customer.trim()
              ? { value: data }
              : { issues: [{ path: ['customer'], message: 'Enter a customer name' }] };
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
