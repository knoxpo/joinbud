// A-30 counterexample: the same service, but live code hands its descriptor on.

import { calculateAverage } from 'virtual:joinbud/compute/accounting';
import { service } from '@joinbud/di';

const Reports = service(() => ({ average: (values: number[]) => calculateAverage(values) }), {
  name: 'reports',
  providedIn: 'root',
});

(globalThis as { joinbudProviders?: unknown[] }).joinbudProviders = [Reports];
