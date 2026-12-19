import { createRegistry } from '@joinbud/native-api';
import { authorizeOrderFixture, createOrderScope, localNote, readOrder } from './orders.ts';
import { createReportingService } from './reports.server.ts';

const reports = createReportingService();

export default createRegistry({
  handlers: [readOrder, reports.handler, localNote],
  authorize: authorizeOrderFixture,
  createScope: (context) => createOrderScope(context, reports.observe),
});
