import {
  adminCustomerQuerySchema,
  adminOrderSchema,
  adminOrdersQuerySchema,
  type AdminCustomerResponse,
  type AdminOrder,
  type AdminOrdersResponse,
} from '@kape/contract';
import { and, asc, desc, eq, ilike, isNotNull, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { writeAudit } from '../audit/writeAudit.js';
import type { Database } from '../db/client.js';
import { orderStatusEvents, orders, staff } from '../db/schema.js';
import { localMoment } from '../domain/zonedTime.js';
import { HttpError } from '../http.js';
import { hydrate, toStaffOrder } from '../orders/loadOrder.js';
import { loadShopTimezone } from '../read/loadTimezone.js';

const PAGE_SIZE = 50;
const notFound = () => new HttpError(404, 'NOT_FOUND', 'We could not find that order.');

/** "+63 917 123 4567", "639171234567" and "0917-123-4567" are all 09171234567. Null when it is not a mobile number. */
export function normalizePhone(text: string): string | null {
  const digits = text.replace(/[\s\-().]/g, '');
  const local = digits.startsWith('+63') ? `0${digits.slice(3)}` : digits.startsWith('63') && digits.length === 12 ? `0${digits.slice(2)}` : digits;
  return /^09\d{9}$/.test(local) ? local : null;
}

/** Escapes % and _ so a search for "50%" finds "50%" and not everything. */
function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

function decodeCursor(cursor: string): number {
  const id = Number(Buffer.from(cursor, 'base64url').toString('utf8'));
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'VALIDATION', 'That page marker is not valid.', { fields: { cursor: 'Not a valid page marker' } });
  return id;
}

const encodeCursor = (id: number) => Buffer.from(String(id), 'utf8').toString('base64url');

type OrdersQuery = z.output<typeof adminOrdersQuerySchema>;

/**
 * Orders for a range of pickup days, newest first, 50 at a time. Filters are all optional; the range defaults to today.
 * `q` finds an order number or a name anywhere in it, and a phone number in any common form.
 */
export async function listAdminOrders(db: Database, query: OrdersQuery, now: Date): Promise<AdminOrdersResponse> {
  const today = localMoment(now, await loadShopTimezone(db)).date;
  const from = query.from ?? query.to ?? today;
  const to = query.to ?? query.from ?? today;
  if (from > to) throw new HttpError(400, 'VALIDATION', 'Some details need another look.', { fields: { from: 'The first day is after the last day' } });

  const conditions: (SQL | undefined)[] = [
    sql`${orders.businessDate} >= ${from}`,
    sql`${orders.businessDate} <= ${to}`,
    query.status ? eq(orders.status, query.status) : undefined,
    query.type ? eq(orders.orderType, query.type) : undefined,
    query.paid === 'true' ? isNotNull(orders.paidAt) : query.paid === 'false' ? isNull(orders.paidAt) : undefined,
    query.cursor ? lt(orders.id, decodeCursor(query.cursor)) : undefined,
  ];

  if (query.q) {
    const phone = normalizePhone(query.q);
    conditions.push(or(ilike(orders.number, likePattern(query.q)), ilike(orders.customerName, likePattern(query.q)), phone ? eq(orders.phone, phone) : undefined));
  }

  const rows = await db
    .select()
    .from(orders)
    .where(and(...conditions))
    .orderBy(desc(orders.id))
    .limit(PAGE_SIZE + 1);

  const page = rows.slice(0, PAGE_SIZE);
  const last = page.at(-1);
  return { orders: (await hydrate(db, page)).map(toStaffOrder), nextCursor: rows.length > PAGE_SIZE && last ? encodeCursor(last.id) : null };
}

/** One order with its whole history, each step with the name of the person who made it. */
export async function loadAdminOrder(db: Database, publicId: string): Promise<AdminOrder> {
  const [row] = await db.select().from(orders).where(eq(orders.publicId, publicId)).limit(1);
  if (!row) throw notFound();
  const [hydrated] = await hydrate(db, [row]);
  if (!hydrated) throw notFound();

  const events = await db
    .select({ status: orderStatusEvents.status, at: orderStatusEvents.changedAt, actor: orderStatusEvents.actor, staffName: staff.name })
    .from(orderStatusEvents)
    .leftJoin(staff, eq(staff.id, orderStatusEvents.staffId))
    .where(eq(orderStatusEvents.orderId, row.id))
    .orderBy(asc(orderStatusEvents.changedAt), asc(orderStatusEvents.id));

  return adminOrderSchema.parse({ ...toStaffOrder(hydrated), events: events.map((event) => ({ status: event.status, at: event.at.toISOString(), actor: event.actor, staffName: event.staffName })) });
}

/** Every order placed with one phone number. A phone is cleared 30 days after its order ends, so this reaches that far. */
export async function loadCustomerOrders(db: Database, input: z.input<typeof adminCustomerQuerySchema>): Promise<AdminCustomerResponse> {
  const { phone: typed } = adminCustomerQuerySchema.parse(input);
  const phone = normalizePhone(typed);
  if (!phone) throw new HttpError(400, 'VALIDATION', 'Some details need another look.', { fields: { phone: 'Use a number like 0917 123 4567' } });

  const rows = await db.select().from(orders).where(eq(orders.phone, phone)).orderBy(desc(orders.id)).limit(200);
  const shaped = (await hydrate(db, rows)).map(toStaffOrder);
  const totalCentavos = shaped.filter((order) => order.status === 'collected' && order.paidAt !== null).reduce((sum, order) => sum + order.totalCentavos, 0);
  return { phone, orders: shaped, count: shaped.length, totalCentavos };
}

/**
 * Clears the payment on an order: a "paid" that was tapped by mistake. Works in any status. Nothing happens, and
 * nothing is logged, when the order was not marked paid.
 */
export async function clearPayment(db: Database, actorId: number, publicId: string): Promise<AdminOrder> {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(orders).where(eq(orders.publicId, publicId)).for('update');
    if (!row) throw notFound();
    if (row.paymentMethod === null) return;
    await tx.update(orders).set({ paymentMethod: null, paidAt: null, updatedAt: sql`now()` }).where(eq(orders.id, row.id));
    await writeAudit(tx, {
      staffId: actorId,
      entity: 'order',
      entityId: `${row.number} ${row.businessDate}`,
      action: 'unpay',
      before: { paymentMethod: row.paymentMethod },
      after: { paymentMethod: null },
    });
  });
  return loadAdminOrder(db, publicId);
}
