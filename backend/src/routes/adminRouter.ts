import {
  adminGroupMoveRequestSchema,
  adminClosureRequestSchema,
  adminCustomerQuerySchema,
  adminHoursRequestSchema,
  adminMenuGroupCreateRequestSchema,
  adminMenuGroupPatchRequestSchema,
  adminMenuItemCreateRequestSchema,
  adminMenuItemPatchRequestSchema,
  adminMoveRequestSchema,
  adminOptionValuePatchRequestSchema,
  adminOrdersQuerySchema,
  adminResetPasswordRequestSchema,
  adminStaffCreateRequestSchema,
  adminStaffPatchRequestSchema,
  auditQuerySchema,
  salesCsvQuerySchema,
  salesReportQuerySchema,
  type AdminMenuGroupsResponse,
  type AdminMenuItemsResponse,
  type AdminResetPasswordResponse,
  type AdminStaffCreateResponse,
  type AdminStaffListResponse,
} from '@kape/contract';
import { Router } from 'express';
import { listAudit } from '../admin/auditView.js';
import { addClosure, loadAdminShop, removeClosure, updateOpeningHours } from '../admin/shopAdmin.js';
import { createMenuGroup, moveMenuGroup, updateMenuGroup } from '../admin/groupsAdmin.js';
import { createMenuItem, loadAdminMenu, moveMenuItem, updateMenuItem } from '../admin/menuAdmin.js';
import { updateOptionValue } from '../admin/optionsAdmin.js';
import { salesCsv, salesReport } from '../admin/reports.js';
import { clearPayment, listAdminOrders, loadAdminOrder, loadCustomerOrders } from '../admin/ordersAdmin.js';
import { PUBLIC_ID_PATTERN } from '../orders/orderNumber.js';
import { ITEM_ID_PATTERN } from '../admin/slug.js';
import { createStaffAccount, listStaff, resetStaffPassword, updateStaffAccount } from '../admin/staffAdmin.js';
import { loadToday } from '../admin/today.js';
import { requireManager, requireStaff, staffOf } from '../auth/requireStaff.js';
import type { Database } from '../db/client.js';
import { HttpError, parseOrThrow } from '../http.js';

export type AdminRouterOptions = { db: Database; now: () => Date };

function idFrom(value: string | string[] | undefined): number {
  const id = typeof value === 'string' && /^\d{1,15}$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(404, 'NOT_FOUND', 'We could not find that.');
  return id;
}

function itemIdFrom(value: string | string[] | undefined): string {
  if (typeof value !== 'string' || !ITEM_ID_PATTERN.test(value)) throw new HttpError(404, 'NOT_FOUND', 'We could not find that menu item.');
  return value;
}

function groupIdFrom(value: string | string[] | undefined): string {
  if (typeof value !== 'string' || !ITEM_ID_PATTERN.test(value)) throw new HttpError(404, 'NOT_FOUND', 'We could not find that menu group.');
  return value;
}

function publicIdFrom(value: string | string[] | undefined): string {
  if (typeof value !== 'string' || !PUBLIC_ID_PATTERN.test(value)) throw new HttpError(404, 'NOT_FOUND', 'We could not find that order.');
  return value;
}

/** The manager's tools. Everything here needs a signed-in manager; a barista gets 403. */
export function createAdminRouter({ db, now }: AdminRouterOptions) {
  const router = Router();

  router.use(requireStaff({ db, now }), requireManager);
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/today', async (_req, res) => {
    res.json(await loadToday(db, now()));
  });

  router.get('/staff', async (_req, res) => {
    const body: AdminStaffListResponse = { staff: await listStaff(db) };
    res.json(body);
  });

  router.post('/staff', async (req, res) => {
    const request = parseOrThrow(adminStaffCreateRequestSchema, req.body);
    const body: AdminStaffCreateResponse = await createStaffAccount(db, staffOf(res).id, request);
    res.status(201).json(body);
  });

  router.patch('/staff/:id', async (req, res) => {
    const request = parseOrThrow(adminStaffPatchRequestSchema, req.body);
    res.json(await updateStaffAccount(db, staffOf(res).id, idFrom(req.params.id), request, now()));
  });

  router.post('/staff/:id/reset-password', async (req, res) => {
    // An empty POST (no body at all) still means "make a random one".
    const { password } = parseOrThrow(adminResetPasswordRequestSchema, req.body ?? {});
    const body: AdminResetPasswordResponse = await resetStaffPassword(db, staffOf(res).id, idFrom(req.params.id), now(), password);
    res.json(body);
  });

  router.get('/menu', async (_req, res) => {
    res.json(await loadAdminMenu(db));
  });

  router.post('/menu-items', async (req, res) => {
    const request = parseOrThrow(adminMenuItemCreateRequestSchema, req.body);
    res.status(201).json(await createMenuItem(db, staffOf(res).id, request, now()));
  });

  router.patch('/menu-items/:id', async (req, res) => {
    const request = parseOrThrow(adminMenuItemPatchRequestSchema, req.body);
    res.json(await updateMenuItem(db, staffOf(res).id, itemIdFrom(req.params.id), request, now()));
  });

  router.post('/menu-items/:id/move', async (req, res) => {
    const { direction } = parseOrThrow(adminMoveRequestSchema, req.body);
    const body: AdminMenuItemsResponse = { items: await moveMenuItem(db, staffOf(res).id, itemIdFrom(req.params.id), direction) };
    res.json(body);
  });

  router.post('/menu-groups', async (req, res) => {
    const request = parseOrThrow(adminMenuGroupCreateRequestSchema, req.body);
    res.status(201).json(await createMenuGroup(db, staffOf(res).id, request, now()));
  });

  router.patch('/menu-groups/:id', async (req, res) => {
    const request = parseOrThrow(adminMenuGroupPatchRequestSchema, req.body);
    res.json(await updateMenuGroup(db, staffOf(res).id, groupIdFrom(req.params.id), request, now()));
  });

  router.post('/menu-groups/:id/move', async (req, res) => {
    const { direction, list } = parseOrThrow(adminGroupMoveRequestSchema, req.body);
    const body: AdminMenuGroupsResponse = { groups: await moveMenuGroup(db, staffOf(res).id, groupIdFrom(req.params.id), direction, list) };
    res.json(body);
  });

  router.patch('/option-values/:id', async (req, res) => {
    const request = parseOrThrow(adminOptionValuePatchRequestSchema, req.body);
    res.json(await updateOptionValue(db, staffOf(res).id, idFrom(req.params.id), request, now()));
  });

  router.get('/orders', async (req, res) => {
    res.json(await listAdminOrders(db, parseOrThrow(adminOrdersQuerySchema, req.query), now()));
  });

  router.get('/orders/:publicId', async (req, res) => {
    res.json(await loadAdminOrder(db, publicIdFrom(req.params.publicId)));
  });

  router.delete('/orders/:publicId/payment', async (req, res) => {
    res.json(await clearPayment(db, staffOf(res).id, publicIdFrom(req.params.publicId)));
  });

  router.get('/customers', async (req, res) => {
    res.json(await loadCustomerOrders(db, parseOrThrow(adminCustomerQuerySchema, req.query)));
  });

  router.get('/reports/sales', async (req, res) => {
    res.json(await salesReport(db, parseOrThrow(salesReportQuerySchema, req.query)));
  });

  router.get('/reports/sales.csv', async (req, res) => {
    const { from, to, kind } = parseOrThrow(salesCsvQuerySchema, req.query);
    const { filename, body } = await salesCsv(db, { from, to }, kind);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"` }).send(body);
  });

  router.get('/shop', async (_req, res) => {
    res.json(await loadAdminShop(db, now()));
  });

  router.put('/opening-hours', async (req, res) => {
    const request = parseOrThrow(adminHoursRequestSchema, req.body);
    res.json(await updateOpeningHours(db, staffOf(res).id, request, now()));
  });

  router.post('/closures', async (req, res) => {
    const request = parseOrThrow(adminClosureRequestSchema, req.body);
    res.status(201).json(await addClosure(db, staffOf(res).id, request, now()));
  });

  router.delete('/closures/:date', async (req, res) => {
    const date = req.params.date;
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(404, 'NOT_FOUND', 'The shop is not closed on that day.');
    res.json(await removeClosure(db, staffOf(res).id, date, now()));
  });

  router.get('/audit', async (req, res) => {
    res.json(await listAudit(db, parseOrThrow(auditQuerySchema, req.query)));
  });

  return router;
}
