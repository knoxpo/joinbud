import { field, form, group, type MatrixAxes } from '@joinbud/forms';
import { type ChoiceSlotProps, Field } from '@joinbud/forms/ui';
import type { ChoiceFixtureDriver, FixtureEntry, FixtureOption } from './driver.js';

interface Pending<T> {
  readonly signal: AbortSignal;
  finish(value: T): void;
}

const searches = new Map<string, Pending<FixtureEntry[]> & { fail(error: Error): void }>();
const searchAttempts = new Map<string, number>();
let lookup: Pending<FixtureOption[]> | undefined;
let matrix: Pending<MatrixAxes> | undefined;

const axes = {
  rows: [
    { value: 'billing', label: 'Billing' },
    { value: 'support', label: 'Support', disabled: true },
  ],
  columns: [
    { value: 'read', label: 'Read' },
    { value: 'write', label: 'Write' },
  ],
};

const tags = [
  { value: 'engineering', label: 'Engineering Operations' },
  { value: 'success', label: 'Customer Success North' },
  { value: 'finance', label: 'Finance and Accounting' },
  { value: 'people', label: 'People Operations' },
];

export const model = form({
  structure: group({
    customer: field<string, { tier: string }>({
      ui: {
        kind: 'select',
        label: 'Customer',
        tree: true,
        vlookup: true,
        options: {
          load({ query, signal }) {
            searchAttempts.set(query, (searchAttempts.get(query) ?? 0) + 1);
            return new Promise<FixtureEntry[]>((finish, fail) =>
              searches.set(query, { signal, finish, fail }),
            );
          },
          resolveSelected(_ids, { signal }) {
            return new Promise<FixtureOption[]>((finish) => {
              lookup = { signal, finish };
            });
          },
        },
      },
    }),
    tags: field<string[]>({
      ui: {
        kind: 'multiSelect',
        label: 'Tags',
        options: tags,
        chips: { mode: 'capped', maxRows: 1 },
      },
    }),
    currency: field<string>({
      ui: {
        kind: 'select',
        label: 'Currency',
        options: [
          {
            id: 'currencies',
            label: 'Currencies',
            children: [
              { value: 'USD', label: 'US Dollar' },
              { value: 'INR', label: 'Indian Rupee' },
            ],
          },
        ],
      },
    }),
    contact: field<string>({
      ui: {
        kind: 'radio',
        label: 'Contact method',
        options: () => [
          { value: 'email', label: 'Email' },
          { value: 'phone', label: 'Phone' },
        ],
      },
    }),
    rating: field<Record<string, string>>({ ui: { kind: 'matrix', label: 'Rating', axes } }),
    permissions: field<Record<string, string[]>>({
      ui: {
        kind: 'matrix',
        label: 'Permissions',
        selection: 'multiple',
        axes: ({ signal }) =>
          new Promise<MatrixAxes>((finish) => {
            matrix = { signal, finish };
          }),
      },
    }),
  }),
  initialValue: () => ({
    customer: 'saved',
    tags: tags.map(({ value }) => value),
    currency: 'USD',
    contact: 'email',
    rating: {},
    permissions: {},
  }),
});

function Prefix({ option, placement }: ChoiceSlotProps<{ tier: string }>) {
  return (
    <span data-placement={placement} data-prefix={option.value}>
      ◆
    </span>
  );
}

function Tier({ option, placement }: ChoiceSlotProps<{ tier: string }>) {
  return (
    option.data && (
      <span data-placement={placement} data-tier={option.value}>
        {option.data.tier}
      </span>
    )
  );
}

export function App() {
  return (
    <main style={{ maxWidth: 420, margin: '1rem auto' }}>
      <Field node={model.fields.customer} optionSlots={{ prefix: Prefix, suffix: Tier }} />
      <div style={{ width: 210 }}>
        <Field node={model.fields.tags} />
        <Field
          node={model.fields.tags}
          config={{ label: 'Wrapped tags', chips: { mode: 'wrap' } }}
        />
      </div>
      <Field node={model.fields.currency} />
      <Field node={model.fields.contact} />
      <Field node={model.fields.rating} />
      <Field node={model.fields.permissions} />
    </main>
  );
}

export const driver: ChoiceFixtureDriver = {
  searching: (query) => searches.has(query),
  searchAttempts: (query) => searchAttempts.get(query) ?? 0,
  searchAborted: (query) => searches.get(query)?.signal.aborted === true,
  finishSearch: (query, options) => searches.get(query)?.finish(options),
  failSearch: (query) => searches.get(query)?.fail(new Error('Unavailable fixture response')),
  lookingUp: () => lookup !== undefined,
  lookupAborted: () => lookup?.signal.aborted === true,
  finishLookup: (options) => lookup?.finish(options),
  matrixLoading: () => matrix !== undefined,
  finishMatrix: () => matrix?.finish(axes),
  readonlyCustomer: () => model.fields.customer.setReadonly(true),
  disableMatrix: () => model.fields.permissions.setDisabled(true),
  value: () => model.value.peek(),
};
