// PRD 14.2: the compute callers are exported so other fixtures can reach them.
import { calculateAverage, calculateTotal } from 'virtual:joinbud/compute/accounting';

export function unusedReport(values) {
  return calculateAverage(values);
}

export function unusedInvoice() {
  return calculateTotal({ quantity: 2, unitPriceMinor: 500n });
}

export function formatGreeting(name) {
  return `Hello, ${name}`;
}
