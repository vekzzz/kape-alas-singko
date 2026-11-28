import type { StaffMenuResponse } from '@kape/contract';
import { asc, eq } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { menuGroups, menuItems } from '../db/schema.js';

/** What the board's menu panel needs: every item on the menu with its exact count, which customers only see at 3 or fewer. */
export async function loadStaffMenu(db: Database): Promise<StaffMenuResponse> {
  const [groups, items] = await Promise.all([
    db.select({ id: menuGroups.id, name: menuGroups.name }).from(menuGroups).where(eq(menuGroups.isActive, true)).orderBy(asc(menuGroups.morningPosition)),
    db
      .select({ id: menuItems.id, groupId: menuItems.groupId, name: menuItems.name, isSoldOut: menuItems.isSoldOut, stockQuantity: menuItems.stockQuantity })
      .from(menuItems)
      .where(eq(menuItems.isActive, true))
      .orderBy(asc(menuItems.groupId), asc(menuItems.position)),
  ]);
  return { groups, items };
}
