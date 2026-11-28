import {
  adminStaffCreateRequestSchema,
  adminStaffPatchRequestSchema,
  auditQuerySchema,
  type AdminResetPasswordResponse,
  type AdminStaffCreateResponse,
  type AdminStaffListResponse,
} from '@kape/contract';
import { Router } from 'express';
import { listAudit } from '../admin/auditView.js';
import { createStaffAccount, listStaff, resetStaffPassword, updateStaffAccount } from '../admin/staffAdmin.js';
import { loadToday } from '../admin/today.js';
import { requireManager, requireStaff, staffOf } from '../auth/requireStaff.js';
import type { Database } from '../db/client.js';
import { HttpError, parseOrThrow } from '../http.js';

export type AdminRouterOptions = { db: Database; now: () => Date };

function idFrom(value: string | string[] | undefined): number {
  const id = typeof value === 'string' && /^\d{1,15}$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(404, 'NOT_FOUND', 'We could not find that account.');
  return id;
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
    const body: AdminResetPasswordResponse = await resetStaffPassword(db, staffOf(res).id, idFrom(req.params.id), now());
    res.json(body);
  });

  router.get('/audit', async (req, res) => {
    res.json(await listAudit(db, parseOrThrow(auditQuerySchema, req.query)));
  });

  return router;
}
