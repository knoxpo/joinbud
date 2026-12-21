// A-32: the binding is only called from inside an effect, which runs later and again.

import { calculateAverage } from 'virtual:joinbud/compute/accounting';
import { effect, signal } from '@joinbud/delta';

const values = signal([1, 2]);
effect(() => {
  void calculateAverage(values());
});
