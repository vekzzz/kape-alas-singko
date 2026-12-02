import {
  groupEditConflictDetailsSchema,
  hoursEditConflictDetailsSchema,
  inUseDetailsSchema,
  ordersAffectedDetailsSchema,
  itemEditConflictDetailsSchema,
  optionValueEditConflictDetailsSchema,
  staffEditConflictDetailsSchema,
  type AdminMenuGroup,
  type AdminMenuItem,
  type AdminOptionValue,
  type AdminShopResponse,
  type OrdersAffectedDetails,
  type AdminStaff,
} from '@kape/contract';
import { ApiRequestError } from '../api/client';

/** The account as it is now, when the server says someone else changed it first. */
export function editConflictAccount(error: unknown): AdminStaff | null {
  if (!(error instanceof ApiRequestError) || error.code !== 'EDIT_CONFLICT') return null;
  const details = staffEditConflictDetailsSchema.safeParse(error.details);
  return details.success ? details.data.current : null;
}

/** The menu item as it is now, when the server says someone else changed it first. */
export function itemEditConflict(error: unknown): AdminMenuItem | null {
  if (!(error instanceof ApiRequestError) || error.code !== 'EDIT_CONFLICT') return null;
  const details = itemEditConflictDetailsSchema.safeParse(error.details);
  return details.success ? details.data.current : null;
}

/** The menu group as it is now, when the server says someone else changed it first. */
export function groupEditConflict(error: unknown): AdminMenuGroup | null {
  if (!(error instanceof ApiRequestError) || error.code !== 'EDIT_CONFLICT') return null;
  const details = groupEditConflictDetailsSchema.safeParse(error.details);
  return details.success ? details.data.current : null;
}

/** The option choice as it is now, when the server says someone else changed it first. */
export function valueEditConflict(error: unknown): AdminOptionValue | null {
  if (!(error instanceof ApiRequestError) || error.code !== 'EDIT_CONFLICT') return null;
  const details = optionValueEditConflictDetailsSchema.safeParse(error.details);
  return details.success ? details.data.current : null;
}

/** The booked orders a change to the hours or closures would leave outside opening time. */
export function ordersAffected(error: unknown): OrdersAffectedDetails['orders'] | null {
  if (!(error instanceof ApiRequestError) || error.code !== 'ORDERS_AFFECTED') return null;
  const details = ordersAffectedDetailsSchema.safeParse(error.details);
  return details.success ? details.data.orders : null;
}

/** The shop settings as they are now, when the server says someone else changed them first. */
export function shopEditConflict(error: unknown): AdminShopResponse | null {
  if (!(error instanceof ApiRequestError) || error.code !== 'EDIT_CONFLICT') return null;
  const details = hoursEditConflictDetailsSchema.safeParse(error.details);
  return details.success ? details.data.current : null;
}

/** The names in the way when a group cannot be archived yet: "Ensaymada, Pan de sal". */
export function itemsInTheWay(error: unknown): string[] {
  if (!(error instanceof ApiRequestError) || error.code !== 'IN_USE') return [];
  const details = inUseDetailsSchema.safeParse(error.details);
  return details.success ? details.data.items.map((item) => item.name) : [];
}

/** What to tell a manager when something they pressed did not work. */
export function adminErrorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.status === 401) return 'Your session ended. Please sign in again.';
    if (error.status === 403) return 'Only managers can do that.';
    if (error.status === 429) return 'Too many tries. Wait a moment and try again.';
    if (error.status >= 500) return 'Something went wrong on the server. Try again in a moment.';
    const field = error.fields ? Object.values(error.fields)[0] : undefined;
    return field ?? error.message;
  }
  return "Couldn't reach the server. Check the connection and try again.";
}

/** True when the server refused because this person is not a manager. */
export function isForbidden(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 403;
}
