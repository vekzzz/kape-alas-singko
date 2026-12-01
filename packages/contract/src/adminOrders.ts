import { z } from 'zod';
import { orderStatusSchema, orderTypeSchema, statusActorSchema } from './common.js';
import { staffOrderSchema } from './staff.js';

// ---------------------------------------------------------------------------
// Order history and customers, as the admin sees them
// ---------------------------------------------------------------------------

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-11-28');

export const adminOrdersQuerySchema = z.object({
  /** First and last pickup day, shop-local, both included. Both default to today. */
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  status: orderStatusSchema.optional(),
  /** `true` is paid orders, `false` is unpaid ones. */
  paid: z.enum(['true', 'false']).optional(),
  type: orderTypeSchema.optional(),
  /** Matches the order number, the name (anywhere in it) or a phone number. */
  q: z.string().trim().max(60).optional(),
  cursor: z.string().min(1).max(40).optional(),
});
export type AdminOrdersQuery = z.input<typeof adminOrdersQuerySchema>;

/** Newest first, 50 at a time. */
export const adminOrdersResponseSchema = z.object({ orders: z.array(staffOrderSchema), nextCursor: z.string().nullable() });
export type AdminOrdersResponse = z.infer<typeof adminOrdersResponseSchema>;

export const adminOrderEventSchema = z.object({
  status: orderStatusSchema,
  at: z.iso.datetime(),
  actor: statusActorSchema,
  /** Who moved it, when it was staff. */
  staffName: z.string().nullable(),
});
export type AdminOrderEvent = z.infer<typeof adminOrderEventSchema>;

/** One order with its full history, each step with the person who made it. */
export const adminOrderSchema = staffOrderSchema.extend({ events: z.array(adminOrderEventSchema) });
export type AdminOrder = z.infer<typeof adminOrderSchema>;

export const adminCustomerQuerySchema = z.object({ phone: z.string().trim().min(1, 'Enter a phone number').max(30) });

/** Everything ordered from one phone number, which is as far back as the phone is kept (30 days). */
export const adminCustomerResponseSchema = z.object({
  /** The number as stored: 09XXXXXXXXX. */
  phone: z.string(),
  orders: z.array(staffOrderSchema),
  count: z.number().int(),
  /** What the paid, collected orders add up to. */
  totalCentavos: z.number().int(),
});
export type AdminCustomerResponse = z.infer<typeof adminCustomerResponseSchema>;
