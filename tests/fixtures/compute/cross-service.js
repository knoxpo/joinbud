// A-31 across modules: every importer only injects the service and reads one member.

import { inject } from '@joinbud/di';
import { Invoices } from './shared-service.js';
import './cross-service-part.js';

globalThis.addEventListener('click', () => inject(Invoices).total(2));
