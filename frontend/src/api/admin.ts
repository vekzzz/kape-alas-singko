import {
  adminResetPasswordResponseSchema,
  adminStaffCreateResponseSchema,
  adminStaffListResponseSchema,
  adminStaffSchema,
  adminTodayResponseSchema,
  auditResponseSchema,
  type AdminStaffCreateRequest,
  type AdminStaffPatchRequest,
  type AuditQuery,
} from '@kape/contract';
import { apiGet, apiPatch, apiPost } from './client';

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

export function resetAdminStaffPassword(token: string, id: number) {
  return apiPost(`${ADMIN}/staff/${id}/reset-password`, adminResetPasswordResponseSchema, {}, auth(token));
}

/** Only the filters that are set go into the address. */
export function auditPath(query: AuditQuery): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  const text = params.toString();
  return `${ADMIN}/audit${text ? `?${text}` : ''}`;
}

export function fetchAudit(token: string, query: AuditQuery, signal?: AbortSignal) {
  return apiGet(auditPath(query), auditResponseSchema, signal, auth(token));
}

/** Any signed-in person can change their own password. */
export function changeMyPassword(token: string, currentPassword: string, newPassword: string) {
  return apiPost('/api/v1/staff/me/password', asIs, { currentPassword, newPassword }, auth(token));
}
