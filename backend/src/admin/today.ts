import type { AdminTodayResponse } from '@kape/contract';
import { and, asc, eq, gt, isNotNull, lte, or, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { menuItems, orders, shopSettings } from '../db/schema.js';
import { localMoment } from '../domain/zonedTime.js';
import { LOW_STOCK } from '../read/loadMenu.js';
import { loadShopTimezone } from '../read/loadTimezone.js';

/** The numbers on the admin home page, for today's pickups. */
export async function loadToday(db: Database, now: Date): Promise<AdminTodayResponse> {
  const date = localMoment(now, await loadShopTimezone(db)).date;

  const [totals] = await db
    .select({
      orders: sql<number>`count(*) filter (where ${orders.status} <> 'cancelled')::int`,
      open: sql<number>`count(*) filter (where ${orders.status} in ('received', 'preparing', 'ready'))::int`,
      revenue: sql<number>`coalesce(sum(${orders.totalCentavos}) filter (where ${orders.status} = 'collected' and ${orders.paidAt} is not null), 0)::int`,
      unpaid: sql<number>`count(*) filter (where ${orders.status} = 'collected' and ${orders.paidAt} is null)::int`,
    })
    .from(orders)
    .where(eq(orders.businessDate, date));

  const soldOut = await db
    .select({ itemId: menuItems.id, name: menuItems.name })
    .from(menuItems)
    .where(and(eq(menuItems.isActive, true), or(eq(menuItems.isSoldOut, true), eq(menuItems.stockQuantity, 0))))
    .orderBy(asc(menuItems.name));

  const lowStock = await db
    .select({ itemId: menuItems.id, name: menuItems.name, remaining: sql<number>`${menuItems.stockQuantity}::int` })
    .from(menuItems)
    .where(and(eq(menuItems.isActive, true), isNotNull(menuItems.stockQuantity), gt(menuItems.stockQuantity, 0), lte(menuItems.stockQuantity, LOW_STOCK)))
    .orderBy(asc(menuItems.stockQuantity), asc(menuItems.name));

  const [shop] = await db.select({ acceptingOrders: shopSettings.acceptingOrders }).from(shopSettings).where(eq(shopSettings.id, 1));

  return {
    date,
    acceptingOrders: shop?.acceptingOrders ?? true,
    orders: totals?.orders ?? 0,
    open: totals?.open ?? 0,
    revenueCentavos: totals?.revenue ?? 0,
    unpaidCollected: totals?.unpaid ?? 0,
    soldOut,
    lowStock,
  };
}
