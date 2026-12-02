import type { AuditAction, AuditEntity, AuditQuery, AuditResponse } from '@kape/contract';
import { and, desc, eq, gte, lt } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { auditLog, staff } from '../db/schema.js';
import { addDays, instantAt } from '../domain/zonedTime.js';
import { HttpError } from '../http.js';
import { loadShopTimezone } from '../read/loadTimezone.js';

const PAGE_SIZE = 50;

function decodeCursor(cursor: string): number {
  const id = Number(Buffer.from(cursor, 'base64url').toString('utf8'));
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'VALIDATION', 'That page marker is not valid.', { fields: { cursor: 'Not a valid page marker' } });
  return id;
}

const encodeCursor = (id: number) => Buffer.from(String(id), 'utf8').toString('base64url');

type AuditFilters = Omit<AuditQuery, 'staffId'> & { staffId?: number };

/** Changes, newest first, 50 at a time. `from` and `to` are shop-local dates, both included. */
export async function listAudit(db: Database, query: AuditFilters): Promise<AuditResponse> {
  const timezone = await loadShopTimezone(db);
  const conditions = [
    query.staffId !== undefined ? eq(auditLog.staffId, query.staffId) : undefined,
    query.entity ? eq(auditLog.entity, query.entity) : undefined,
    query.from ? gte(auditLog.at, instantAt(query.from, 0, timezone)) : undefined,
    query.to ? lt(auditLog.at, instantAt(addDays(query.to, 1), 0, timezone)) : undefined,
    query.cursor ? lt(auditLog.id, decodeCursor(query.cursor)) : undefined,
  ];

  const rows = await db
    .select({ entry: auditLog, staffName: staff.name })
    .from(auditLog)
    .innerJoin(staff, eq(staff.id, auditLog.staffId))
    .where(and(...conditions))
    .orderBy(desc(auditLog.id))
    .limit(PAGE_SIZE + 1);

  const page = rows.slice(0, PAGE_SIZE);
  const last = page.at(-1);
  return {
    entries: page.map(({ entry, staffName }) => ({
      id: entry.id,
      at: entry.at.toISOString(),
      staff: { id: entry.staffId, name: staffName },
      entity: entry.entity as AuditEntity,
      entityId: entry.entityId,
      action: entry.action as AuditAction,
      before: (entry.before as Record<string, unknown> | null) ?? null,
      after: (entry.after as Record<string, unknown> | null) ?? null,
    })),
    nextCursor: rows.length > PAGE_SIZE && last ? encodeCursor(last.entry.id) : null,
  };
}
