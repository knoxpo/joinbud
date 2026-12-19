import { createClient, createLocalTransport, createRegistry } from '@joinbud/native-api';
import { apiRoutes } from './contracts.ts';
import { authorizeOrderFixture, createOrderScope, localNote, readOrder } from './orders.ts';

export const localRegistry = createRegistry({
  handlers: [readOrder, localNote],
  authorize: authorizeOrderFixture,
  createScope: (context) => createOrderScope(context),
});
export const localClient = createClient(apiRoutes, createLocalTransport(localRegistry));
