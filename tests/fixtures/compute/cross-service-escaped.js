// A-31 across modules: one importer hands the descriptor on, so nothing is proven.

import { inject } from '@joinbud/di';
import { Invoices } from './shared-service.js';

globalThis.addEventListener('click', () => inject(Invoices).total(2));
globalThis.joinbudFixtureService = Invoices;
