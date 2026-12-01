import {
  adminClosureRequestSchema,
  adminHoursRequestSchema,
  type AdminClosureRequest,
  type AdminHoursRequest,
  type AdminShopResponse,
  type OrdersAffectedDetails,
} from '@kape/contract';
import { asc, eq, gte, inArray } from 'drizzle-orm';
import { writeAudit } from '../audit/writeAudit.js';
import type { Database, Executor } from '../db/client.js';
import { openingHours, orders, shopClosures, shopSettings } from '../db/schema.js';
import { nextVersion, sameVersion } from '../db/version.js';
import { isPickupOffered, type Hours } from '../domain/openHours.js';
import { clockToMinutes, localMoment, minutesToClock } from '../domain/zonedTime.js';
import { HttpError } from '../http.js';

const toClock = (value: string) => minutesToClock(clockToMinutes(value));
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

async function readSettings(tx: Executor, lock = false) {
  const query = tx.select().from(shopSettings).where(eq(shopSettings.id, 1));
  const [settings] = await (lock ? query.for('update') : query);
  if (!settings) throw new Error('shop_settings is empty. Run "npm run db:seed".');
  return settings;
}

async function readHours(tx: Executor): Promise<Hours[]> {
  const rows = await tx.select().from(openingHours).orderBy(asc(openingHours.weekday));
  return rows.map((row) => ({ weekday: row.weekday, opensAt: toClock(row.opensAt), closesAt: toClock(row.closesAt), isClosed: row.isClosed }));
}

export async function loadAdminShop(db: Database, now: Date): Promise<AdminShopResponse> {
  const settings = await readSettings(db);
  const today = localMoment(now, settings.timezone).date;
  const [hours, closures] = await Promise.all([readHours(db), db.select().from(shopClosures).where(gte(shopClosures.closedOn, today)).orderBy(asc(shopClosures.closedOn))]);
  return {
    name: settings.name,
    address: settings.address,
    timezone: settings.timezone,
    orderPrefix: settings.orderPrefix,
    slotMinutes: settings.slotMinutes,
    minLeadMinutes: settings.minLeadMinutes,
    acceptingOrders: settings.acceptingOrders,
    openingHours: hours,
    closures: closures.map((closure) => ({ date: closure.closedOn, reason: closure.reason })),
    updatedAt: settings.updatedAt.toISOString(),
  };
}

/**
 * Booked orders still to make or hand over, with a pickup time from now on, that would no longer be offered under
 * these hours and closure dates. They are not touched: the manager decides what to do with each one.
 */
async function affectedOrders(tx: Executor, now: Date, timezone: string, slotMinutes: number, hours: readonly Hours[], closedDates: ReadonlySet<string>): Promise<OrdersAffectedDetails['orders']> {
  const pending = await tx
    .select({ publicId: orders.publicId, number: orders.number, name: orders.customerName, pickupAt: orders.pickupAt, status: orders.status })
    .from(orders)
    .where(inArray(orders.status, ['received', 'preparing', 'ready']))
    .orderBy(asc(orders.pickupAt));
  return pending
    .filter((order) => order.pickupAt.getTime() >= now.getTime() && !isPickupOffered(order.pickupAt, timezone, slotMinutes, hours, closedDates))
    .map((order) => ({ publicId: order.publicId, number: order.number, name: order.name, pickupAt: order.pickupAt.toISOString(), status: order.status as OrdersAffectedDetails['orders'][number]['status'] }));
}

function refuseAffected(affected: OrdersAffectedDetails['orders'], what: string): never {
  throw new HttpError(
    409,
    'ORDERS_AFFECTED',
    `${affected.length} booked order${affected.length === 1 ? ' falls' : 's fall'} outside ${what}. Cancel or keep ${affected.length === 1 ? 'it' : 'them'}, then save again to confirm.`,
    { details: { orders: affected } },
  );
}

const describeDay = (day: Hours) => `${DAY_NAMES[day.weekday]} ${day.isClosed ? 'closed' : `${day.opensAt}-${day.closesAt}`}`;

/**
 * Replaces the whole week's opening hours. Applies from now on: orders that are already placed keep their pickup time
 * and are only listed, never cancelled. If some would fall outside the new hours, nothing is saved until the
 * caller sends the same change again with `confirm: true`. The week is versioned by the shop settings row.
 */
export async function updateOpeningHours(db: Database, actorId: number, request: AdminHoursRequest, now: Date): Promise<AdminShopResponse> {
  const { hours, updatedAt, confirm } = adminHoursRequestSchema.parse(request);
  const wanted: Hours[] = [...hours].sort((a, b) => a.weekday - b.weekday);

  await db.transaction(async (tx) => {
    const settings = await readSettings(tx, true);
    if (!sameVersion(settings.updatedAt, updatedAt)) {
      throw new HttpError(409, 'EDIT_CONFLICT', 'The shop settings were changed by someone else. Reload to see the latest.', { details: { current: await loadAdminShop(db, now) } });
    }

    const current = await readHours(tx);
    const before = current.map(describeDay);
    const after = wanted.map(describeDay);
    if (JSON.stringify(before) === JSON.stringify(after)) return;

    const closed = new Set((await tx.select({ date: shopClosures.closedOn }).from(shopClosures)).map((row) => row.date));
    const affected = await affectedOrders(tx, now, settings.timezone, settings.slotMinutes, wanted, closed);
    if (affected.length > 0 && !confirm) refuseAffected(affected, 'the new opening hours');

    for (const day of wanted) {
      await tx
        .insert(openingHours)
        .values({ weekday: day.weekday, opensAt: day.opensAt, closesAt: day.closesAt, isClosed: day.isClosed })
        .onConflictDoUpdate({ target: openingHours.weekday, set: { opensAt: day.opensAt, closesAt: day.closesAt, isClosed: day.isClosed } });
    }
    await tx.update(shopSettings).set({ updatedAt: nextVersion(settings.updatedAt, now) }).where(eq(shopSettings.id, 1));

    // Only the days that changed go in the log.
    const changed = after.map((text, index) => (text === before[index] ? null : index)).filter((index): index is number => index !== null);
    await writeAudit(tx, {
      staffId: actorId,
      entity: 'opening_hours',
      entityId: 'week',
      action: 'update',
      before: Object.fromEntries(changed.map((index) => [DAY_NAMES[index] ?? String(index), before[index]?.slice(4)])),
      after: Object.fromEntries(changed.map((index) => [DAY_NAMES[index] ?? String(index), after[index]?.slice(4)])),
    });
  });

  return loadAdminShop(db, now);
}

function requireFuture(date: string, today: string): void {
  if (date < today) throw new HttpError(400, 'VALIDATION', 'Some details need another look.', { fields: { date: 'A day that has passed cannot be changed' } });
}

/** Closes the shop on a date, today or later. Orders booked for that day are listed first, as with the hours. */
export async function addClosure(db: Database, actorId: number, request: AdminClosureRequest, now: Date): Promise<AdminShopResponse> {
  const { date, reason, confirm } = adminClosureRequestSchema.parse(request);

  await db.transaction(async (tx) => {
    const settings = await readSettings(tx, true);
    requireFuture(date, localMoment(now, settings.timezone).date);

    const [existing] = await tx.select().from(shopClosures).where(eq(shopClosures.closedOn, date));
    if (existing) throw new HttpError(409, 'IN_USE', `The shop is already closed on ${date} (${existing.reason}).`, { fields: { date: 'Already closed that day' } });

    const closed = new Set((await tx.select({ date: shopClosures.closedOn }).from(shopClosures)).map((row) => row.date));
    closed.add(date);
    const affected = await affectedOrders(tx, now, settings.timezone, settings.slotMinutes, await readHours(tx), closed);
    const onThatDay = affected.filter((order) => localMoment(new Date(order.pickupAt), settings.timezone).date === date);
    if (onThatDay.length > 0 && !confirm) refuseAffected(onThatDay, 'that day');

    await tx.insert(shopClosures).values({ closedOn: date, reason });
    await writeAudit(tx, { staffId: actorId, entity: 'closure', entityId: date, action: 'create', after: { reason } });
  });

  return loadAdminShop(db, now);
}

/** Opens the shop again on a closure date, today or later. */
export async function removeClosure(db: Database, actorId: number, date: string, now: Date): Promise<AdminShopResponse> {
  await db.transaction(async (tx) => {
    const settings = await readSettings(tx, true);
    requireFuture(date, localMoment(now, settings.timezone).date);
    const removed = await tx.delete(shopClosures).where(eq(shopClosures.closedOn, date)).returning();
    const [closure] = removed;
    if (!closure) throw new HttpError(404, 'NOT_FOUND', 'The shop is not closed on that day.');
    await writeAudit(tx, { staffId: actorId, entity: 'closure', entityId: date, action: 'delete', before: { reason: closure.reason } });
  });
  return loadAdminShop(db, now);
}
