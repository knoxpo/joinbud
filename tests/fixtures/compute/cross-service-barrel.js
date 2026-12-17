// A-31 across modules: reached through a re-export, which hands it to anyone.

import { inject } from '@joinbud/di';
import { Invoices } from './cross-service-reexport.js';

globalThis.addEventListener('click', () => inject(Invoices).total(2));
