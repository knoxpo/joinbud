import { defineRoute } from '@joinbud/native-api';
import { z } from 'zod';

const orderId = z.string().regex(/^JB-[0-9]{5}$/);

export const orderRoute = defineRoute({
  id: 'orders.get',
  exposure: 'portable',
  permission: 'orders:read',
  input: z.strictObject({ id: orderId, waitMs: z.int().nonnegative().max(20_000).optional() }),
  output: z.strictObject({
    id: orderId,
    customer: z.string(),
    totalCents: z.int().nonnegative(),
    scopeUses: z.int().positive(),
  }),
});

export const localNoteRoute = defineRoute({
  id: 'orders.note',
  exposure: 'local',
  input: z.strictObject({ id: orderId }),
  output: z.strictObject({ note: z.string() }),
});

export const reportRoute = defineRoute({
  id: 'reports.summary',
  exposure: 'server',
  permission: 'reports:read',
  input: z.strictObject({ id: orderId }),
  output: z.strictObject({
    volume: z.string(),
    started: z.int().nonnegative(),
    disposed: z.int().nonnegative(),
    cancelled: z.int().nonnegative(),
  }),
});

export const apiRoutes = { order: orderRoute, localNote: localNoteRoute, report: reportRoute };
