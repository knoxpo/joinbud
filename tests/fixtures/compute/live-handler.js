// PRD 14.2: the same source, with one caller reachable from an event handler.
import { unusedInvoice } from './spec.js';

globalThis.addEventListener('click', () => unusedInvoice());
