import { z } from 'zod';
import { orderStatusSchema } from './common.js';
import { openingHoursSchema, shopClosureSchema } from './read.js';

// ---------------------------------------------------------------------------
// Opening hours and closures, as the admin edits them
// ---------------------------------------------------------------------------

export const adminShopResponseSchema = z.object({
  name: z.string(),
  address: z.string(),
  timezone: z.string(),
  /** Shown, not edited here: the prefix of order numbers, the length of a pickup slot, and the shortest notice. */
  orderPrefix: z.string(),
  slotMinutes: z.number().int(),
  minLeadMinutes: z.number().int(),
  acceptingOrders: z.boolean(),
  /** Seven rows, Sunday (0) to Saturday (6). */
  openingHours: z.array(openingHoursSchema),
  /** From today on. */
  closures: z.array(shopClosureSchema),
  /** Send it back with an hours edit. If the shop settings changed in between, the answer is EDIT_CONFLICT. */
  updatedAt: z.iso.datetime(),
});
export type AdminShopResponse = z.infer<typeof adminShopResponseSchema>;

const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));

export const adminHoursRequestSchema = z.object({
  /** The whole week, each weekday once. */
  hours: z
    .array(openingHoursSchema)
    .length(7, 'Give all seven days')
    .superRefine((hours, context) => {
      const days = new Set(hours.map((day) => day.weekday));
      if (days.size !== 7) context.addIssue({ code: 'custom', message: 'Give each day of the week once' });
      hours.forEach((day, index) => {
        if (minutes(day.closesAt) <= minutes(day.opensAt)) context.addIssue({ code: 'custom', path: [index, 'closesAt'], message: 'Closing time has to be after opening time' });
      });
    }),
  updatedAt: z.iso.datetime(),
  /** Save even though some booked orders now fall outside opening time. */
  confirm: z.boolean().optional(),
});
export type AdminHoursRequest = z.input<typeof adminHoursRequestSchema>;

export const adminClosureRequestSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-25'),
  reason: z.string().trim().min(1, 'Say why the shop is closed').max(60, 'Keep the reason to 60 characters'),
  confirm: z.boolean().optional(),
});
export type AdminClosureRequest = z.input<typeof adminClosureRequestSchema>;

/** `details` on a 409 ORDERS_AFFECTED: the booked orders that would be left outside opening time. */
export const ordersAffectedDetailsSchema = z.object({
  orders: z.array(z.object({ publicId: z.string(), number: z.string(), name: z.string(), pickupAt: z.iso.datetime(), status: orderStatusSchema })),
});
export type OrdersAffectedDetails = z.infer<typeof ordersAffectedDetailsSchema>;

export const hoursEditConflictDetailsSchema = z.object({ current: adminShopResponseSchema });
