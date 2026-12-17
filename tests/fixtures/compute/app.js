// A small application: one binding is called, the other imported binding never is.
import { calculateTotal, scale } from 'virtual:joinbud/compute/accounting';

// biome-ignore lint/correctness/noUnusedVariables: the fixture is the uncalled function.
function neverCalled() {
  return scale(1n, 2);
}

globalThis.joinbudFixture = { total: (input) => calculateTotal(input) };
