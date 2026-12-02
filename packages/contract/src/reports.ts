import { z } from 'zod';
import { cancelReasonSchema, paymentMethodSchema } from './common.js';

// ---------------------------------------------------------------------------
// Sales report
// ---------------------------------------------------------------------------

/** The longest range a report covers, in business days. */
export const REPORT_MAX_DAYS = 31;

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-11-28');

export const salesReportQuerySchema = z.object({ from: dateSchema, to: dateSchema });
export type SalesReportQuery = z.input<typeof salesReportQuerySchema>;

export const CSV_KINDS = ['orders', 'items'] as const;
export const csvKindSchema = z.enum(CSV_KINDS);
export type CsvKind = z.infer<typeof csvKindSchema>;

export const salesCsvQuerySchema = salesReportQuerySchema.extend({ kind: csvKindSchema });
export type SalesCsvQuery = z.input<typeof salesCsvQuerySchema>;

const money = z.number().int();

/**
 * Sales for a range of pickup days (shop-local, both ends included). Takings count orders that were collected and
 * paid, so the totals, the items, the hours, the days and the payment split all add up to the same number.
 */
export const salesReportSchema = z.object({
  from: dateSchema,
  to: dateSchema,
  /** Orders in the range that were not cancelled. */
  orders: z.number().int(),
  /** Collected and paid. */
  revenueCentavos: money,
  /** Collected but never marked paid, most recent first, up to 100. */
  unpaidCollected: z.array(z.object({ publicId: z.string(), number: z.string(), businessDate: dateSchema, name: z.string(), totalCentavos: money })),
  /** How many orders were cancelled, by reason, most first. */
  cancelled: z.array(z.object({ reason: cancelReasonSchema, count: z.number().int() })),
  byPayment: z.array(z.object({ method: paymentMethodSchema, orders: z.number().int(), revenueCentavos: money })),
  /** Best sellers first. Uses the item's current name, or the name it was sold under if it is off the menu. */
  byItem: z.array(z.object({ itemId: z.string().nullable(), name: z.string(), quantity: z.number().int(), revenueCentavos: money })),
  /** The shop-local hour of pickup, 0 to 23, for the hours that had sales. */
  byHour: z.array(z.object({ hour: z.number().int().min(0).max(23), orders: z.number().int(), revenueCentavos: money })),
  /** Every day in the range, including days with no sales. */
  byDay: z.array(z.object({ date: dateSchema, orders: z.number().int(), revenueCentavos: money })),
});
export type SalesReport = z.infer<typeof salesReportSchema>;
