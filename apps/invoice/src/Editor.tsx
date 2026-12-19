import type { ArrayControls, FormNode, NodeFor } from '@joinbud/forms';
import { handleSubmit, useField } from '@joinbud/forms/react';
import {
  BoundField,
  Button,
  createFormUI,
  DefaultSelect,
  Field,
  FieldArray,
  FieldArrayItem,
  type SelectWidgetProps,
} from '@joinbud/forms/ui';
import '@joinbud/forms/ui/styles.css';
import { useInject, useSignalValue } from '@joinbud/react';
import { useState } from 'react';
import { createAdjustment, createLine, type Invoice, invoice, type line } from './model';

function InvoiceSelect<TData>(props: SelectWidgetProps<TData>) {
  return (
    <div data-invoice-widget="select">
      <DefaultSelect {...props} />
    </div>
  );
}

const { BoundField: InvoiceBoundField } = createFormUI({ widgets: { select: InvoiceSelect } });

function LineAdjustments({ node }: { node: NodeFor<typeof line>['fields']['adjustments'] }) {
  return (
    <div className="invoice-adjustments">
      <FieldArray node={node} createItem={createAdjustment}>
        {({ rows, addButtonProps }) => (
          <>
            {rows.map((adjustment, index) => (
              <FieldArrayItem
                key={adjustment.id}
                node={adjustment}
                label={`Adjustment ${index + 1}`}
                className="invoice-adjustment"
              >
                {({ removeButtonProps }) => (
                  <div className="invoice-adjustment-fields">
                    <Field node={adjustment.fields.reason} />
                    <Button {...removeButtonProps} variant="danger">
                      Remove adjustment
                    </Button>
                  </div>
                )}
              </FieldArrayItem>
            ))}
            <div>
              <Button {...addButtonProps} variant="ghost">
                <span aria-hidden="true">+</span> Add adjustment
              </Button>
            </div>
          </>
        )}
      </FieldArray>
    </div>
  );
}

function InvoiceLines({ node }: { node: FormNode<Invoice['lines']> & ArrayControls<typeof line> }) {
  return (
    <section className="invoice-card" aria-labelledby="invoice-lines-title">
      <header className="invoice-card-heading">
        <h2 id="invoice-lines-title">Line items</h2>
        <p>Drag a line by its handle or use the move buttons.</p>
      </header>
      <FieldArray node={node} createItem={createLine}>
        {({
          rows,
          addButtonProps,
          addFirstButtonProps,
          addAtButtonProps,
          removeAtButtonProps,
          removeFirstButtonProps,
          removeLastButtonProps,
        }) => (
          <>
            {rows.map((row, index) => (
              <FieldArrayItem
                key={row.id}
                node={row}
                label={`Line ${index + 1}`}
                config={{ reorder: true }}
                className="invoice-line"
              >
                {({ removeButtonProps, moveButtonProps, dragHandleProps }) => (
                  <>
                    <div className="invoice-line-actions">
                      <Button {...dragHandleProps} variant="ghost">
                        <span className="joinbud-drag-grip" aria-hidden="true" />
                      </Button>
                      <div className="invoice-line-commands">
                        <Button
                          {...moveButtonProps('up')}
                          variant="ghost"
                          aria-label="Move line up"
                          title="Move line up"
                        >
                          <span aria-hidden="true">↑</span>
                        </Button>
                        <Button
                          {...moveButtonProps('down')}
                          variant="ghost"
                          aria-label="Move line down"
                          title="Move line down"
                        >
                          <span aria-hidden="true">↓</span>
                        </Button>
                        <Button {...removeButtonProps} variant="danger">
                          Remove line
                        </Button>
                      </div>
                    </div>
                    <div className="invoice-line-fields">
                      <Field node={row.fields.item} />
                      <Field node={row.fields.quantity} />
                    </div>
                    <LineAdjustments node={row.fields.adjustments} />
                  </>
                )}
              </FieldArrayItem>
            ))}
            <div className="invoice-line-add">
              <Button {...addButtonProps}>
                <span aria-hidden="true">+</span> Add line
              </Button>
              <details className="invoice-row-options">
                <summary>More row actions</summary>
                <div className="invoice-row-options-menu">
                  <Button {...addFirstButtonProps} variant="ghost">
                    Add first row
                  </Button>
                  <Button {...addAtButtonProps(1)} variant="ghost">
                    Insert second row
                  </Button>
                  <Button {...removeFirstButtonProps} variant="danger">
                    Remove first row
                  </Button>
                  <Button {...removeAtButtonProps(1)} variant="danger">
                    Remove second row
                  </Button>
                  <Button {...removeLastButtonProps} variant="danger">
                    Remove last row
                  </Button>
                </div>
              </details>
            </div>
          </>
        )}
      </FieldArray>
    </section>
  );
}

export default function Editor() {
  const doc = useInject(invoice);
  const f = doc.fields;
  const customer = useField(f.customer);
  const paid = useField(f.paid);
  const currency = useField(f.currency);
  const delivery = useField(f.delivery);
  const tags = useField(f.tags);
  const files = useField(f.attachments);
  const firstQuantity = useSignalValue(f.lines.value)[0]?.quantity;
  const [show, setShow] = useState(true);
  const [saved, setSaved] = useState<Invoice>();
  return (
    <form className="invoice-editor" noValidate onSubmit={handleSubmit(doc, setSaved)}>
      <header className="invoice-editor-heading">
        <h1>Invoice</h1>
        <Button type="submit" variant="primary">
          Save invoice
        </Button>
      </header>
      <div className="invoice-grid">
        <InvoiceLines node={f.lines} />
        <section className="invoice-card invoice-details" aria-labelledby="invoice-details-title">
          <header className="invoice-card-heading">
            <h2 id="invoice-details-title">Invoice details</h2>
          </header>
          <details open className="invoice-customer">
            <summary>Customer details</summary>
            <BoundField binding={customer} />
          </details>
          <div className="invoice-details-pair">
            <Field node={f.due} />
            <InvoiceBoundField binding={currency} />
          </div>
          <div className="invoice-payment-controls">
            <BoundField binding={delivery} />
            <BoundField binding={paid} />
          </div>
          <BoundField binding={tags} />
          <section className="invoice-files" aria-label="Invoice attachments">
            <Button variant="ghost" aria-expanded={show} onClick={() => setShow((value) => !value)}>
              {show ? 'Hide attachments' : 'Show attachments'}
            </Button>
            {show && <BoundField binding={files} />}
          </section>
        </section>
      </div>
      <div className="invoice-model-output">
        <output aria-label="Attachment names">
          {files.value.map((file) => file.name).join(', ')}
        </output>
        <output aria-label="Model customer">{customer.value}</output>
        <output aria-label="First quantity">{String(firstQuantity ?? 'empty')}</output>
        <output aria-label="Payment">
          {paid.value ? 'paid' : 'unpaid'} {delivery.value} {currency.value} {tags.value.join(',')}
        </output>
      </div>
      {saved && (
        <div className="invoice-card invoice-receipt">
          <p role="status">
            Saved {saved.customer} with {saved.lines.length}{' '}
            {saved.lines.length === 1 ? 'line' : 'lines'}
          </p>
          {saved.due && (
            <p>
              Due date <output aria-label="Saved due date">{saved.due}</output>
            </p>
          )}
          <details>
            <summary>View saved line items</summary>
            <output aria-label="Saved invoice lines">{JSON.stringify(saved.lines, null, 2)}</output>
          </details>
        </div>
      )}
    </form>
  );
}
