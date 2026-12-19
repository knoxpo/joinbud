import { defineHandler } from '@joinbud/native-api';
import Decimal from 'decimal.js';
import { reportRoute } from './contracts.ts';

export const serverOnlyMarker = 'STAGE3_SERVER_ONLY_REPORT_IMPLEMENTATION';
interface Counts {
  started: number;
  disposed: number;
  cancelled: number;
}

export function createReportingService() {
  const lifecycle = new Map<string, Counts>();
  return {
    observe(id: string, event: keyof Counts) {
      const counts = lifecycle.get(id) ?? { started: 0, disposed: 0, cancelled: 0 };
      counts[event] += 1;
      lifecycle.set(id, counts);
    },
    handler: defineHandler(reportRoute, ({ id }) => {
      if (!process.env.JOINBUD_FIXTURE_REPORT_SECRET) throw new Error(serverOnlyMarker);
      const volume = new Decimal(4_500).add(2_750).add(6_250).dividedBy(100).toFixed(2);
      return { volume, ...(lifecycle.get(id) ?? { started: 0, disposed: 0, cancelled: 0 }) };
    }),
  };
}
