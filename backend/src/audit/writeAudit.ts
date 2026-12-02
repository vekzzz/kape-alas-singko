import type { AuditAction, AuditEntity } from '@kape/contract';
import type { Executor } from '../db/client.js';
import { auditLog } from '../db/schema.js';

type Fields = Record<string, unknown>;

export type AuditEntry = {
  staffId: number;
  entity: AuditEntity;
  entityId: string | number;
  action: AuditAction;
  before?: Fields | null;
  after?: Fields | null;
};

/** Records one change. Pass the transaction that makes the change, so the two succeed or fail together. */
export async function writeAudit(tx: Executor, entry: AuditEntry): Promise<void> {
  await tx.insert(auditLog).values({
    staffId: entry.staffId,
    entity: entry.entity,
    entityId: String(entry.entityId),
    action: entry.action,
    before: entry.before ?? null,
    after: entry.after ?? null,
  });
}

/** The fields that differ between two versions of a row, as a before and an after. Null when nothing changed. */
export function changedFields(before: Fields, after: Fields): { before: Fields; after: Fields } | null {
  const changedBefore: Fields = {};
  const changedAfter: Fields = {};
  for (const key of Object.keys(after)) {
    if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue;
    changedBefore[key] = before[key];
    changedAfter[key] = after[key];
  }
  return Object.keys(changedAfter).length === 0 ? null : { before: changedBefore, after: changedAfter };
}
