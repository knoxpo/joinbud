// Components are compiled in the browser, so the compiler loads first.
import '@angular/compiler';
import { Component, provideZonelessChangeDetection } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { toAngularSignal } from '@joinbud/delta-angular';
import { createInvoice, money } from './invoice.ts';

const invoice = createInvoice();

const App = Component({
  selector: 'app-root',
  template: `
    <main>
      <h1>Invoice for {{ customer() }}</h1>
      <label>
        Customer
        <input aria-label="Customer" [value]="customer()" (input)="setCustomer($any($event.target).value)" />
      </label>
      <table>
        <thead>
          <tr><th>Item</th><th>Quantity</th><th>Unit price</th><th>Amount</th><th></th></tr>
        </thead>
        <tbody>
          @for (line of lines(); track line.id) {
            <tr [attr.data-line]="line.id">
              <td>{{ line.description }}</td>
              <td>
                <input type="number" min="0" [attr.aria-label]="'Quantity of ' + line.description"
                  [value]="line.quantity" (input)="setQuantity(line.id, $any($event.target).valueAsNumber)" />
              </td>
              <td>{{ money(line.unitPriceMinor) }}</td>
              <td>{{ money(amount(line)) }}</td>
              <td><button type="button" (click)="remove(line.id)">Remove</button></td>
            </tr>
          }
        </tbody>
      </table>
      <button id="add" type="button" (click)="add()">Add line</button>
      <dl>
        <dt>Subtotal</dt><dd id="subtotal">{{ money(subtotal()) }}</dd>
        <dt>Discount</dt>
        <dd><input type="number" min="0" aria-label="Discount" [value]="discount() / 100"
          (input)="setDiscount($any($event.target).valueAsNumber)" /></dd>
        <dt>Tax ({{ rate() / 100 }}%)</dt><dd id="tax">{{ money(tax()) }}</dd>
        <dt>Total</dt><dd id="total"><strong>{{ money(total()) }}</strong></dd>
      </dl>
      <h2>Largest lines</h2>
      <ol id="largest">
        @for (line of largest(); track line.id) {
          <li>{{ line.description }}: {{ money(amount(line)) }}</li>
        }
      </ol>
    </main>
  `,
})(
  class {
    readonly lines = toAngularSignal(invoice.lines.snapshot);
    readonly customer = toAngularSignal(invoice.details.field('customer'));
    readonly subtotal = toAngularSignal(invoice.subtotal);
    readonly discount = toAngularSignal(invoice.discountMinor);
    readonly tax = toAngularSignal(invoice.tax);
    readonly total = toAngularSignal(invoice.total);
    readonly rate = toAngularSignal(invoice.details.field('taxBasisPoints'));
    readonly largest = toAngularSignal(invoice.largest.snapshot);
    readonly money = money;
    readonly amount = invoice.amount;
    add() {
      invoice.add();
    }
    remove(id: string) {
      invoice.remove(id);
    }
    setQuantity(id: string, quantity: number) {
      invoice.setQuantity(id, quantity);
    }
    setDiscount(value: number) {
      invoice.discountMinor.set(Math.round(value * 100) || 0);
    }
    setCustomer(value: string) {
      invoice.details.field('customer').set(value);
    }
  },
);

bootstrapApplication(App, { providers: [provideZonelessChangeDetection()] });
