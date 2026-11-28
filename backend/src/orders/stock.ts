import { STOCK_MAX, type NotEnoughStockDetails } from '@kape/contract';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import type { Executor } from '../db/client.js';
import { menuItems } from '../db/schema.js';
import { HttpError } from '../http.js';

/**
 * Takes the ordered quantities off the items that are counted. Run inside the order's transaction: the rows are
 * locked (in id order, so two orders cannot deadlock), and if any counted item has fewer left than ordered the whole
 * order is refused with NOT_ENOUGH_STOCK and nothing is taken. Items that are not counted are left alone.
 * Counts change here without moving the item's `updated_at`, so an admin form that is open is not made stale by sales.
 */
export async function takeStock(tx: Executor, lines: { itemId: string; quantity: number }[]): Promise<void> {
  const wanted = new Map<string, number>();
  for (const line of lines) wanted.set(line.itemId, (wanted.get(line.itemId) ?? 0) + line.quantity);
  if (wanted.size === 0) return;

  const rows = await tx
    .select({ id: menuItems.id, name: menuItems.name, stock: menuItems.stockQuantity })
    .from(menuItems)
    .where(inArray(menuItems.id, [...wanted.keys()]))
    .orderBy(asc(menuItems.id))
    .for('update');

  const short: NotEnoughStockDetails['items'] = [];
  for (const row of rows) {
    if (row.stock !== null && row.stock < (wanted.get(row.id) ?? 0)) short.push({ itemId: row.id, name: row.name, available: row.stock });
  }
  if (short.length > 0) {
    const [only] = short;
    const message = short.length === 1 && only ? `Only ${only.available} ${only.name} left.` : 'Some of your items have fewer left than you asked for.';
    throw new HttpError(409, 'NOT_ENOUGH_STOCK', message, { details: { items: short } });
  }

  for (const row of rows) {
    if (row.stock !== null) await tx.update(menuItems).set({ stockQuantity: row.stock - (wanted.get(row.id) ?? 0) }).where(eq(menuItems.id, row.id));
  }
}

/**
 * Puts a cancelled order's quantities back on the items that are counted. Run inside the cancelling transaction.
 * An item that is no longer counted is left alone, and a count never goes above the maximum.
 */
export async function restoreStock(tx: Executor, orderId: number): Promise<void> {
  await tx.execute(sql`
    update menu_items as m
    set stock_quantity = least(${STOCK_MAX}::int, m.stock_quantity + s.quantity)
    from (
      select menu_item_id, sum(quantity)::int as quantity
      from order_items
      where order_id = ${orderId} and menu_item_id is not null
      group by menu_item_id
    ) as s
    where m.id = s.menu_item_id and m.stock_quantity is not null
  `);
}
