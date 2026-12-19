import { defineHandler, NativeApiError, type RequestContext } from '@joinbud/native-api';
import { localNoteRoute, orderRoute } from './contracts.ts';

export const fixtureReader = 'Bearer fixture-orders-reader';
export const fixtureAuditor = 'Bearer fixture-report-auditor';

export function authorizeOrderFixture({
  authorization,
  permission,
}: {
  authorization?: string;
  permission: string;
}) {
  return (
    (permission === 'orders:read' && authorization === fixtureReader) ||
    (permission === 'reports:read' && authorization === fixtureAuditor)
  );
}

type ScopeEvent = 'started' | 'disposed' | 'cancelled';

interface OrderServices {
  uses: number;
  start(orderId: string): void;
}

export function createOrderScope(
  { signal }: RequestContext,
  observe?: (orderId: string, event: ScopeEvent) => void,
) {
  let activeOrder: string | undefined;
  const services: OrderServices = {
    uses: 0,
    start(id) {
      activeOrder = id;
      observe?.(id, 'started');
    },
  };
  return {
    services,
    dispose() {
      if (activeOrder) {
        if (signal.aborted) observe?.(activeOrder, 'cancelled');
        observe?.(activeOrder, 'disposed');
      }
    },
  };
}

function pause(delay: number, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!delay) return;
  return new Promise<void>((resolve, reject) => {
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, delay);
    signal.addEventListener('abort', cancel, { once: true });
  });
}

const orders = new Map([
  ['JB-00042', { customer: 'Aurora Supply', totalCents: 4_500 }],
  ['JB-00043', { customer: 'Riverbend Goods', totalCents: 2_750 }],
  ['JB-00044', { customer: 'Meridian Labs', totalCents: 6_250 }],
]);

export const readOrder = defineHandler(
  orderRoute,
  async ({ id, waitMs = 0 }, { services, signal }: RequestContext<OrderServices>) => {
    services.start(id);
    services.uses += 1;
    await pause(waitMs, signal);
    const order = orders.get(id);
    if (!order) throw new NativeApiError('NOT_FOUND');
    return { id, ...order, scopeUses: services.uses };
  },
);

export const localNote = defineHandler(localNoteRoute, ({ id }) => ({
  note: `Saved locally for ${id}`,
}));
