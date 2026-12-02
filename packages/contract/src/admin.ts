import { z } from 'zod';
import { staffRoleSchema } from './common.js';
import { MIN_PASSWORD_LENGTH } from './staff.js';

// ---------------------------------------------------------------------------
// Staff accounts
// ---------------------------------------------------------------------------

export const adminStaffSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  email: z.string(),
  role: staffRoleSchema,
  isActive: z.boolean(),
  createdAt: z.iso.datetime(),
  /** Send it back with an edit. If the account changed in between, the answer is EDIT_CONFLICT. */
  updatedAt: z.iso.datetime(),
});
export type AdminStaff = z.infer<typeof adminStaffSchema>;

export const adminStaffListResponseSchema = z.object({ staff: z.array(adminStaffSchema) });
export type AdminStaffListResponse = z.infer<typeof adminStaffListResponseSchema>;

const staffNameSchema = z.string().trim().min(1, 'Name is required').max(80, 'Name is too long');
const staffEmailSchema = z
  .string()
  .trim()
  .email('Email address is not valid')
  .transform((email) => email.toLowerCase());

export const adminStaffCreateRequestSchema = z.object({
  name: staffNameSchema,
  email: staffEmailSchema,
  role: staffRoleSchema,
});
export type AdminStaffCreateRequest = z.input<typeof adminStaffCreateRequestSchema>;

/** The new account, and the password the server made for it. This is the only time the password is shown. */
export const adminStaffCreateResponseSchema = z.object({ staff: adminStaffSchema, password: z.string() });
export type AdminStaffCreateResponse = z.infer<typeof adminStaffCreateResponseSchema>;

export const adminStaffPatchRequestSchema = z
  .object({
    name: staffNameSchema.optional(),
    email: staffEmailSchema.optional(),
    role: staffRoleSchema.optional(),
    isActive: z.boolean().optional(),
    updatedAt: z.iso.datetime(),
  })
  .refine((patch) => patch.name !== undefined || patch.email !== undefined || patch.role !== undefined || patch.isActive !== undefined, 'Nothing to change');
export type AdminStaffPatchRequest = z.input<typeof adminStaffPatchRequestSchema>;

/**
 * Body of a password reset. Leave `password` out and the server makes a random one; send it and the account gets
 * exactly that. Either way the answer carries the new password and the person is signed out everywhere.
 */
export const adminResetPasswordRequestSchema = z.object({
  password: z.string().min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters`).max(200).optional(),
});
export type AdminResetPasswordRequest = z.infer<typeof adminResetPasswordRequestSchema>;

export const adminResetPasswordResponseSchema = z.object({ password: z.string() });
export type AdminResetPasswordResponse = z.infer<typeof adminResetPasswordResponseSchema>;

/** `details` on a 409 EDIT_CONFLICT for a staff account: the account as it is now. */
export const staffEditConflictDetailsSchema = z.object({ current: adminStaffSchema });

// ---------------------------------------------------------------------------
// Today
// ---------------------------------------------------------------------------

export const adminTodayResponseSchema = z.object({
  /** The shop-local business day these numbers are for. */
  date: z.string(),
  acceptingOrders: z.boolean(),
  /** Orders for today's pickups that were not cancelled. */
  orders: z.number().int(),
  /** Orders still to make or hand over: received, preparing or ready. */
  open: z.number().int(),
  /** Paid orders that were collected. */
  revenueCentavos: z.number().int(),
  /** Collected orders nobody has marked paid. */
  unpaidCollected: z.number().int(),
  /** Marked sold out, or counted and at 0. */
  soldOut: z.array(z.object({ itemId: z.string(), name: z.string() })),
  /** Counted items with 1 to 3 left, fewest first. */
  lowStock: z.array(z.object({ itemId: z.string(), name: z.string(), remaining: z.number().int() })),
});
export type AdminTodayResponse = z.infer<typeof adminTodayResponseSchema>;

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------

export const AUDIT_ENTITIES = ['staff', 'menu_item', 'menu_group', 'option_group', 'option_value', 'shop', 'opening_hours', 'closure', 'order'] as const;
export const auditEntitySchema = z.enum(AUDIT_ENTITIES);
export type AuditEntity = z.infer<typeof auditEntitySchema>;

export const AUDIT_ACTIONS = ['create', 'update', 'delete', 'archive', 'restore', 'move', 'reset_password', 'change_password', 'unpay'] as const;
export const auditActionSchema = z.enum(AUDIT_ACTIONS);
export type AuditAction = z.infer<typeof auditActionSchema>;

export const auditEntrySchema = z.object({
  id: z.number().int(),
  at: z.iso.datetime(),
  staff: z.object({ id: z.number().int(), name: z.string() }),
  entity: auditEntitySchema,
  entityId: z.string(),
  action: auditActionSchema,
  /** Only the fields that changed. Null when there is nothing to show (a create, or a password reset). */
  before: z.record(z.string(), z.unknown()).nullable(),
  after: z.record(z.string(), z.unknown()).nullable(),
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;

export const auditQuerySchema = z.object({
  staffId: z.coerce.number().int().positive().optional(),
  entity: auditEntitySchema.optional(),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-11-28')
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-11-28')
    .optional(),
  cursor: z.string().min(1).max(100).optional(),
});
export type AuditQuery = z.input<typeof auditQuerySchema>;

export const auditResponseSchema = z.object({ entries: z.array(auditEntrySchema), nextCursor: z.string().nullable() });
export type AuditResponse = z.infer<typeof auditResponseSchema>;
