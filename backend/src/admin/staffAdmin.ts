import { randomBytes } from 'node:crypto';
import {
  adminStaffCreateRequestSchema,
  adminStaffPatchRequestSchema,
  type AdminStaff,
  type AdminStaffCreateRequest,
  type AdminStaffPatchRequest,
  type StaffRole,
} from '@kape/contract';
import { and, asc, eq, isNull, ne } from 'drizzle-orm';
import { changedFields, writeAudit } from '../audit/writeAudit.js';
import { hashPassword } from '../auth/passwords.js';
import type { Database, Executor } from '../db/client.js';
import { staff, staffSessions } from '../db/schema.js';
import { nextVersion, sameVersion } from '../db/version.js';
import { HttpError } from '../http.js';

const UNIQUE_VIOLATION = '23505';

type StaffRow = typeof staff.$inferSelect;

export function toAdminStaff(row: StaffRow): AdminStaff {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role as StaffRole,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The fields of an account that the audit log may keep. Never the password hash. */
function auditable(row: Pick<StaffRow, 'name' | 'email' | 'role' | 'isActive'>) {
  return { name: row.name, email: row.email, role: row.role, isActive: row.isActive };
}

function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string }).code ?? (error as { cause?: { code?: string } }).cause?.code;
  return code === UNIQUE_VIOLATION;
}

const emailTaken = (email: string) => new HttpError(409, 'EMAIL_TAKEN', `There is already an account for ${email}.`, { fields: { email: 'Another account uses this email' } });
const notFound = () => new HttpError(404, 'NOT_FOUND', 'We could not find that account.');

/** A password the server makes: 20 characters from 15 random bytes. Shown once, then only its hash is kept. */
export function generatePassword(): string {
  return randomBytes(15).toString('base64url');
}

/** Ends every sign-in a person has, so a switched-off or reset account cannot keep using an old token. */
async function revokeSessionsOf(tx: Executor, staffId: number, now: Date): Promise<void> {
  await tx.update(staffSessions).set({ revokedAt: now }).where(and(eq(staffSessions.staffId, staffId), isNull(staffSessions.revokedAt)));
}

export async function listStaff(db: Database): Promise<AdminStaff[]> {
  const rows = await db.select().from(staff).orderBy(asc(staff.name), asc(staff.id));
  return rows.map(toAdminStaff);
}

export async function createStaffAccount(db: Database, actorId: number, input: AdminStaffCreateRequest): Promise<{ staff: AdminStaff; password: string }> {
  const { name, email, role } = adminStaffCreateRequestSchema.parse(input);
  const password = generatePassword();
  const passwordHash = await hashPassword(password);

  try {
    const created = await db.transaction(async (tx) => {
      const [row] = await tx.insert(staff).values({ name, email, role, passwordHash }).returning();
      if (!row) throw new Error('Staff insert returned no row');
      await writeAudit(tx, { staffId: actorId, entity: 'staff', entityId: row.id, action: 'create', after: auditable(row) });
      return row;
    });
    return { staff: toAdminStaff(created), password };
  } catch (error) {
    if (isUniqueViolation(error)) throw emailTaken(email);
    throw error;
  }
}

/**
 * Edits an account. The caller sends the `updatedAt` it loaded; if the account has moved on, nothing is saved
 * and the answer carries the account as it is now. Switching someone off ends their sessions at once.
 * An account that is already like the request is returned as it is, with no new version and no audit entry.
 */
export async function updateStaffAccount(db: Database, actorId: number, id: number, request: AdminStaffPatchRequest, now: Date): Promise<AdminStaff> {
  const patch = adminStaffPatchRequestSchema.parse(request);

  try {
    return await db.transaction(async (tx) => {
      // Lock every active manager first, so two managers switching each other off cannot both succeed.
      const managers = await tx.select({ id: staff.id }).from(staff).where(and(eq(staff.role, 'manager'), eq(staff.isActive, true))).for('update');
      const [current] = await tx.select().from(staff).where(eq(staff.id, id)).for('update');
      if (!current) throw notFound();
      if (!sameVersion(current.updatedAt, patch.updatedAt)) {
        throw new HttpError(409, 'EDIT_CONFLICT', 'This account was changed by someone else. Reload to see the latest.', { details: { current: toAdminStaff(current) } });
      }

      const next = {
        name: patch.name ?? current.name,
        email: patch.email ?? current.email,
        role: patch.role ?? current.role,
        isActive: patch.isActive ?? current.isActive,
      };
      const diff = changedFields(auditable(current), next);
      if (!diff) return toAdminStaff(current);

      const losesManager = current.role === 'manager' && current.isActive && !(next.role === 'manager' && next.isActive);
      if (losesManager && current.id === actorId) throw new HttpError(409, 'LAST_MANAGER', "You can't switch yourself off or give up your own manager role.");
      if (losesManager && managers.length <= 1) throw new HttpError(409, 'LAST_MANAGER', 'There must always be at least one active manager.');

      const [row] = await tx
        .update(staff)
        .set({ ...next, updatedAt: nextVersion(current.updatedAt, now) })
        .where(eq(staff.id, id))
        .returning();
      if (!row) throw notFound();
      if (current.isActive && !row.isActive) await revokeSessionsOf(tx, id, now);
      await writeAudit(tx, { staffId: actorId, entity: 'staff', entityId: id, action: 'update', before: diff.before, after: diff.after });
      return toAdminStaff(row);
    });
  } catch (error) {
    if (isUniqueViolation(error) && patch.email) throw emailTaken(patch.email);
    throw error;
  }
}

/**
 * Gives someone a new password, the one the manager chose or a random one, and signs them out everywhere.
 * The password is not kept in the audit log.
 */
export async function resetStaffPassword(db: Database, actorId: number, id: number, now: Date, chosen?: string): Promise<{ password: string }> {
  if (id === actorId) throw new HttpError(400, 'VALIDATION', 'Use "Change my password" for your own account.');
  const password = chosen ?? generatePassword();
  const passwordHash = await hashPassword(password);

  await db.transaction(async (tx) => {
    const updated = await tx.update(staff).set({ passwordHash }).where(eq(staff.id, id)).returning({ id: staff.id });
    if (updated.length === 0) throw notFound();
    await revokeSessionsOf(tx, id, now);
    await writeAudit(tx, { staffId: actorId, entity: 'staff', entityId: id, action: 'reset_password' });
  });
  return { password };
}

/** Changes your own password and signs out every other device, but not this one. */
export async function changeOwnPassword(db: Database, staffId: number, sessionId: number, newPassword: string, now: Date): Promise<void> {
  const passwordHash = await hashPassword(newPassword);
  await db.transaction(async (tx) => {
    await tx.update(staff).set({ passwordHash }).where(eq(staff.id, staffId));
    await tx
      .update(staffSessions)
      .set({ revokedAt: now })
      .where(and(eq(staffSessions.staffId, staffId), isNull(staffSessions.revokedAt), ne(staffSessions.id, sessionId)));
    await writeAudit(tx, { staffId, entity: 'staff', entityId: staffId, action: 'change_password' });
  });
}
