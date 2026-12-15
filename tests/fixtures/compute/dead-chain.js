// A-29: the only caller is an uncalled function behind a re-export chain.
import { unusedInvoice } from './reexport.js';

function neverCalled() {
  return unusedInvoice();
}

console.log('still no compute');
