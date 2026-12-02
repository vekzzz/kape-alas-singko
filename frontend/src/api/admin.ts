import {
  adminCustomerResponseSchema,
  adminShopResponseSchema,
  adminMenuGroupSchema,
  adminMenuGroupsResponseSchema,
  adminMenuItemSchema,
  adminMenuItemsResponseSchema,
  adminMenuResponseSchema,
  adminOptionValueSchema,
  adminOrderSchema,
  adminOrdersResponseSchema,
  adminResetPasswordResponseSchema,
  adminStaffCreateResponseSchema,
  adminStaffListResponseSchema,
  adminStaffSchema,
  adminTodayResponseSchema,
  auditResponseSchema,
  salesReportSchema,
  type AdminMenuGroupCreateRequest,
  type AdminClosureRequest,
  type AdminHoursRequest,
  type AdminOrdersQuery,
  type AdminMenuGroupPatchRequest,
  type AdminMenuItemCreateRequest,
  type AdminMenuItemPatchRequest,
  type AdminOptionValuePatchRequest,
  type AdminStaffCreateRequest,
  type MenuOrder,
  type AdminStaffPatchRequest,
  type AuditQuery,
  type SalesCsvQuery,
  type SalesReportQuery,
} from '@kape/contract';
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, apiText } from './client';

const asIs = { parse: (data: unknown) => data };
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const ADMIN = '/api/v1/admin';

export function fetchToday(token: string, signal?: AbortSignal) {
  return apiGet(`${ADMIN}/today`, adminTodayResponseSchema, signal, auth(token));
}

export function fetchAdminStaff(token: string, signal?: AbortSignal) {
  return apiGet(`${ADMIN}/staff`, adminStaffListResponseSchema, signal, auth(token));
}

export function createAdminStaff(token: string, request: AdminStaffCreateRequest) {
  return apiPost(`${ADMIN}/staff`, adminStaffCreateResponseSchema, request, auth(token));
}

export function updateAdminStaff(token: string, id: number, request: AdminStaffPatchRequest) {
  return apiPatch(`${ADMIN}/staff/${id}`, adminStaffSchema, request, auth(token));
}

/** Without `password` the server makes a random one. With it, the account gets exactly that password. */
export function resetAdminStaffPassword(token: string, id: number, password?: string) {
  return apiPost(`${ADMIN}/staff/${id}/reset-password`, adminResetPasswordResponseSchema, password === undefined ? {} : { password }, auth(token));
}

export function fetchAdminMenu(token: string, signal?: AbortSignal) {
  return apiGet(`${ADMIN}/menu`, adminMenuResponseSchema, signal, auth(token));
}

export function createMenuItem(token: string, request: AdminMenuItemCreateRequest) {
  return apiPost(`${ADMIN}/menu-items`, adminMenuItemSchema, request, auth(token));
}

export function updateMenuItem(token: string, id: string, request: AdminMenuItemPatchRequest) {
  return apiPatch(`${ADMIN}/menu-items/${encodeURIComponent(id)}`, adminMenuItemSchema, request, auth(token));
}

/** Moves an item one place within its group. Replies with every item of that group. */
export function moveMenuItem(token: string, id: string, direction: 'up' | 'down') {
  return apiPost(`${ADMIN}/menu-items/${encodeURIComponent(id)}/move`, adminMenuItemsResponseSchema, { direction }, auth(token));
}

export function createMenuGroup(token: string, request: AdminMenuGroupCreateRequest) {
  return apiPost(`${ADMIN}/menu-groups`, adminMenuGroupSchema, request, auth(token));
}

export function updateMenuGroup(token: string, id: string, request: AdminMenuGroupPatchRequest) {
  return apiPatch(`${ADMIN}/menu-groups/${encodeURIComponent(id)}`, adminMenuGroupSchema, request, auth(token));
}

/** Moves a group one place in the morning or the afternoon order. Replies with every group. */
export function moveMenuGroup(token: string, id: string, direction: 'up' | 'down', list: MenuOrder) {
  return apiPost(`${ADMIN}/menu-groups/${encodeURIComponent(id)}/move`, adminMenuGroupsResponseSchema, { direction, list }, auth(token));
}

export function updateOptionValue(token: string, id: number, request: AdminOptionValuePatchRequest) {
  return apiPatch(`${ADMIN}/option-values/${id}`, adminOptionValueSchema, request, auth(token));
}

/** Only the filters that are set go into the address. */
export function withQuery(path: string, query: object): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  const text = params.toString();
  return `${path}${text ? `?${text}` : ''}`;
}

export const auditPath = (query: AuditQuery) => withQuery(`${ADMIN}/audit`, query);

export function fetchAdminOrders(token: string, query: AdminOrdersQuery, signal?: AbortSignal) {
  return apiGet(withQuery(`${ADMIN}/orders`, query), adminOrdersResponseSchema, signal, auth(token));
}

export function fetchAdminOrder(token: string, publicId: string, signal?: AbortSignal) {
  return apiGet(`${ADMIN}/orders/${encodeURIComponent(publicId)}`, adminOrderSchema, signal, auth(token));
}

/** Clears a payment that was marked by mistake. */
export function clearOrderPayment(token: string, publicId: string) {
  return apiDelete(`${ADMIN}/orders/${encodeURIComponent(publicId)}/payment`, adminOrderSchema, auth(token));
}

export function fetchSalesReport(token: string, query: SalesReportQuery, signal?: AbortSignal) {
  return apiGet(withQuery(`${ADMIN}/reports/sales`, query), salesReportSchema, signal, auth(token));
}

/** The CSV as text, for the page to hand to the browser as a download (the token is a header, so a plain link cannot do it). */
export function fetchSalesCsv(token: string, query: SalesCsvQuery, signal?: AbortSignal) {
  return apiText(withQuery(`${ADMIN}/reports/sales.csv`, query), auth(token), signal);
}

export function fetchAdminShop(token: string, signal?: AbortSignal) {
  return apiGet(`${ADMIN}/shop`, adminShopResponseSchema, signal, auth(token));
}

/** Replaces the week. If booked orders would fall outside the new hours the answer is ORDERS_AFFECTED, until `confirm` is true. */
export function saveOpeningHours(token: string, request: AdminHoursRequest) {
  return apiPut(`${ADMIN}/opening-hours`, adminShopResponseSchema, request, auth(token));
}

export function addClosure(token: string, request: AdminClosureRequest) {
  return apiPost(`${ADMIN}/closures`, adminShopResponseSchema, request, auth(token));
}

export function removeClosure(token: string, date: string) {
  return apiDelete(`${ADMIN}/closures/${encodeURIComponent(date)}`, adminShopResponseSchema, auth(token));
}

export function fetchCustomer(token: string, phone: string, signal?: AbortSignal) {
  return apiGet(withQuery(`${ADMIN}/customers`, { phone }), adminCustomerResponseSchema, signal, auth(token));
}

export function fetchAudit(token: string, query: AuditQuery, signal?: AbortSignal) {
  return apiGet(auditPath(query), auditResponseSchema, signal, auth(token));
}

/** Any signed-in person can change their own password. */
export function changeMyPassword(token: string, currentPassword: string, newPassword: string) {
  return apiPost('/api/v1/staff/me/password', asIs, { currentPassword, newPassword }, auth(token));
}
