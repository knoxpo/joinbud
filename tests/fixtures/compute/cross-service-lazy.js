// A-31 across modules: the declaring module is also loaded on demand, as a whole.

import { inject } from '@joinbud/di';
import { Invoices } from './shared-service.js';

globalThis.addEventListener('click', () => inject(Invoices).total(2));
globalThis.addEventListener('keydown', () => import('./shared-service.js'));
