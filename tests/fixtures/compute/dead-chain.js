// A-29: the only caller is an uncalled function behind a re-export chain.
import { unusedInvoice } from './reexport.js';

// biome-ignore lint/correctness/noUnusedVariables: the fixture is the uncalled function.
function neverCalled() {
  return unusedInvoice();
}

console.log('still no compute');
