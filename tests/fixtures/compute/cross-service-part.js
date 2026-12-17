import { inject } from '@joinbud/di';
import { Invoices } from './shared-service.js';

globalThis.addEventListener('keydown', () => {
  const { total } = inject(Invoices);
  total(3);
});
