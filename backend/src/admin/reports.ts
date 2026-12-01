import { REPORT_MAX_DAYS, type CancelReason, type CsvKind, type PaymentMethod, type SalesReport } from '@kape/contract';
import { and, asc, desc, eq, gte, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { menuItems, orderItems, orders } from '../db/schema.js';
import { addDays } from '../domain/zonedTime.js';
import { HttpError } from '../http.js';
import { loadShopTimezone } from '../read/loadTimezone.js';

type Range = { from: string; to: string };

/** Days from the first to the last, both included. */
function daysIn({ from, to }: Range): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

export function checkRange(range: Range): void {
  if (range.from > range.to) throw new HttpError(400, 'VALIDATION', 'Some details need another look.', { fields: { from: 'The first day is after the last day' } });
  if (daysIn(range) > REPORT_MAX_DAYS) {
    throw new HttpError(400, 'VALIDATION', 'Some details need another look.', { fields: { to: `Pick at most ${REPORT_MAX_DAYS} days at a time` } });
  }
}

const inRange = ({ from, to }: Range) => and(gte(orders.businessDate, from), lte(orders.businessDate, to));
/** What counts as takings: collected and paid. */
const takings = (range: Range) => and(inRange(range), eq(orders.status, 'collected'), isNotNull(orders.paidAt));

/** Sales for a range of pickup days, worked out from the orders on request. See `salesReportSchema` for what counts. */
export async function salesReport(db: Database, range: Range): Promise<SalesReport> {
  checkRange(range);
  const timezone = await loadShopTimezone(db);

  const [counts] = await db
    .select({
      orders: sql<number>`count(*) filter (where ${orders.status} <> 'cancelled')::int`,
      revenue: sql<number>`coalesce(sum(${orders.totalCentavos}) filter (where ${orders.status} = 'collected' and ${orders.paidAt} is not null), 0)::int`,
    })
    .from(orders)
    .where(inRange(range));

  const unpaid = await db
    .select({ publicId: orders.publicId, number: orders.number, businessDate: orders.businessDate, name: orders.customerName, totalCentavos: orders.totalCentavos })
    .from(orders)
    .where(and(inRange(range), eq(orders.status, 'collected'), isNull(orders.paidAt)))
    .orderBy(desc(orders.id))
    .limit(100);

  const cancelled = await db
    .select({ reason: orders.cancelReason, count: sql<number>`count(*)::int` })
    .from(orders)
    .where(and(inRange(range), eq(orders.status, 'cancelled')))
    .groupBy(orders.cancelReason)
    .orderBy(desc(sql`count(*)`), asc(orders.cancelReason));

  const byPayment = await db
    .select({ method: orders.paymentMethod, orders: sql<number>`count(*)::int`, revenue: sql<number>`sum(${orders.totalCentavos})::int` })
    .from(orders)
    .where(takings(range))
    .groupBy(orders.paymentMethod)
    .orderBy(asc(orders.paymentMethod));

  const byItem = await db
    .select({
      itemId: orderItems.menuItemId,
      name: sql<string>`coalesce(${menuItems.name}, max(${orderItems.itemName}))`,
      quantity: sql<number>`sum(${orderItems.quantity})::int`,
      revenue: sql<number>`sum(${orderItems.lineTotalCentavos})::int`,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .leftJoin(menuItems, eq(menuItems.id, orderItems.menuItemId))
    // An item that is off the menu is grouped by the name it was sold under, since it has no id any more.
    .where(takings(range))
    .groupBy(orderItems.menuItemId, menuItems.name, sql`case when ${orderItems.menuItemId} is null then ${orderItems.itemName} end`)
    .orderBy(desc(sql`sum(${orderItems.lineTotalCentavos})`), asc(sql`coalesce(${menuItems.name}, max(${orderItems.itemName}))`));

  const hourOf = sql<number>`extract(hour from ${orders.pickupAt} at time zone ${timezone})::int`;
  const byHour = await db
    .select({ hour: hourOf, orders: sql<number>`count(*)::int`, revenue: sql<number>`sum(${orders.totalCentavos})::int` })
    .from(orders)
    .where(takings(range))
    // By column number: the time zone is a query parameter, and the same parameter twice is not the same expression.
    .groupBy(sql`1`)
    .orderBy(asc(sql`1`));

  const dayRows = await db
    .select({ date: orders.businessDate, orders: sql<number>`count(*)::int`, revenue: sql<number>`sum(${orders.totalCentavos})::int` })
    .from(orders)
    .where(takings(range))
    .groupBy(orders.businessDate);
  const perDay = new Map(dayRows.map((row) => [row.date, row]));
  const byDay = Array.from({ length: daysIn(range) }, (_, index) => {
    const date = addDays(range.from, index);
    const row = perDay.get(date);
    return { date, orders: row?.orders ?? 0, revenueCentavos: row?.revenue ?? 0 };
  });

  return {
    from: range.from,
    to: range.to,
    orders: counts?.orders ?? 0,
    revenueCentavos: counts?.revenue ?? 0,
    unpaidCollected: unpaid,
    cancelled: cancelled.flatMap((row) => (row.reason ? [{ reason: row.reason as CancelReason, count: row.count }] : [])),
    byPayment: byPayment.flatMap((row) => (row.method ? [{ method: row.method as PaymentMethod, orders: row.orders, revenueCentavos: row.revenue }] : [])),
    byItem: byItem.map((row) => ({ itemId: row.itemId, name: row.name, quantity: row.quantity, revenueCentavos: row.revenue })),
    byHour: byHour.map((row) => ({ hour: row.hour, orders: row.orders, revenueCentavos: row.revenue })),
    byDay,
  };
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/**
 * One CSV cell. Quotes are doubled and anything with a comma, quote or line break is wrapped. A cell that a
 * spreadsheet would read as a formula (starts with = + - or @) gets a leading apostrophe, so a customer's name
 * cannot run anything when a manager opens the file.
 */
export function csvCell(value: string | number | null): string {
  if (value === null) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function csvLine(cells: (string | number | null)[]): string {
  return cells.map(csvCell).join(',');
}

const pesos = (centavos: number) => (centavos / 100).toFixed(2);

function localText(instant: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(instant)
    .replace(',', '');
}

/** The report as a spreadsheet: one row per order, or one row per item. Phone numbers are never included. */
export async function salesCsv(db: Database, range: Range, kind: CsvKind): Promise<{ filename: string; body: string }> {
  checkRange(range);
  const timezone = await loadShopTimezone(db);
  const filename = `sales-${kind}-${range.from}_${range.to}.csv`;
  // A byte order mark makes Excel read the peso sign and accents as UTF-8.
  const bom = '﻿';

  if (kind === 'items') {
    const report = await salesReport(db, range);
    const lines = [csvLine(['Item', 'Quantity', 'Revenue (PHP)']), ...report.byItem.map((item) => csvLine([item.name, item.quantity, pesos(item.revenueCentavos)]))];
    return { filename, body: `${bom}${lines.join('\r\n')}\r\n` };
  }

  const rows = await db.select().from(orders).where(inRange(range)).orderBy(asc(orders.businessDate), asc(orders.pickupAt), asc(orders.id));
  const lines = [
    csvLine(['Date', 'Number', 'Type', 'Name', 'Pickup', 'Status', 'Cancel reason', 'Total (PHP)', 'Payment', 'Paid at']),
    ...rows.map((row) =>
      csvLine([row.businessDate, row.number, row.orderType, row.customerName, localText(row.pickupAt, timezone), row.status, row.cancelReason, pesos(row.totalCentavos), row.paymentMethod, row.paidAt ? localText(row.paidAt, timezone) : null]),
    ),
  ];
  return { filename, body: `${bom}${lines.join('\r\n')}\r\n` };
}
