// A branch the exact build's defines make literally false.
import { calculateTotal } from 'virtual:joinbud/compute/accounting';

if (__JB_FIXTURE_FEATURE__) calculateTotal({ quantity: 1, unitPriceMinor: 1n });
console.log('feature off');
