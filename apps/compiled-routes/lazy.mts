import { defineRoutes } from '@joinbud/router';
import { mayReadInvoice } from './policies.mts';
export const routes = defineRoutes([
  { id: 'billing.invoice', path: 'invoices/:invoiceId', canActivate: [mayReadInvoice] },
]);
