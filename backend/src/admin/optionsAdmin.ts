import { adminOptionValuePatchRequestSchema, type AdminOptionValue, type AdminOptionValuePatchRequest } from '@kape/contract';
import { asc, eq } from 'drizzle-orm';
import { changedFields, writeAudit } from '../audit/writeAudit.js';
import type { Database } from '../db/client.js';
import { optionGroups, optionValues } from '../db/schema.js';
import { nextVersion, sameVersion } from '../db/version.js';
import { HttpError } from '../http.js';

type ValueRow = typeof optionValues.$inferSelect;

const notFound = () => new HttpError(404, 'NOT_FOUND', 'We could not find that choice.');
const invalid = (field: string, message: string) => new HttpError(400, 'VALIDATION', 'Some details need another look.', { fields: { [field]: message } });

export function toAdminValue(row: ValueRow): AdminOptionValue {
  return { id: row.id, code: row.code, label: row.label, priceDeltaCentavos: row.priceDeltaCentavos, updatedAt: row.updatedAt.toISOString() };
}

/**
 * Changes the label or the extra price of a choice ("Oat milk", +₱40). The code never changes: customers' orders and
 * the apps refer to it. Customers' screens catch up within a minute and checkout uses the new price straight away.
 * Past orders keep the label and price they were bought at.
 *
 * A switch such as "Extra shot" has an off choice (listed first) that must stay free, and an on choice that must cost
 * something: an order only writes a switch down when it costs something.
 */
export async function updateOptionValue(db: Database, actorId: number, id: number, request: AdminOptionValuePatchRequest, now: Date): Promise<AdminOptionValue> {
  const patch = adminOptionValuePatchRequestSchema.parse(request);

  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(optionValues).where(eq(optionValues.id, id)).for('update');
    if (!current) throw notFound();
    if (!sameVersion(current.updatedAt, patch.updatedAt)) {
      throw new HttpError(409, 'EDIT_CONFLICT', 'This choice was changed by someone else. Reload to see the latest.', { details: { current: toAdminValue(current) } });
    }

    const wanted = { label: patch.label ?? current.label, priceDeltaCentavos: patch.priceDeltaCentavos ?? current.priceDeltaCentavos };
    const diff = changedFields({ label: current.label, priceDeltaCentavos: current.priceDeltaCentavos }, wanted);
    if (!diff) return toAdminValue(current);

    const [group] = await tx.select().from(optionGroups).where(eq(optionGroups.id, current.groupId));
    if (!group) throw notFound();
    if (group.kind === 'toggle' && patch.priceDeltaCentavos !== undefined) {
      const [first] = await tx.select({ id: optionValues.id }).from(optionValues).where(eq(optionValues.groupId, group.id)).orderBy(asc(optionValues.position)).limit(1);
      if (first?.id === current.id && wanted.priceDeltaCentavos !== 0) throw invalid('priceDeltaCentavos', 'The "off" choice has to stay free');
      if (first?.id !== current.id && wanted.priceDeltaCentavos === 0) throw invalid('priceDeltaCentavos', 'The "on" choice has to cost something');
    }

    const [row] = await tx.update(optionValues).set({ ...wanted, updatedAt: nextVersion(current.updatedAt, now) }).where(eq(optionValues.id, id)).returning();
    if (!row) throw notFound();
    // The id the log shows is the readable "milk:oat", which still means the same choice after a rename.
    await writeAudit(tx, { staffId: actorId, entity: 'option_value', entityId: `${current.groupId}:${current.code}`, action: 'update', before: diff.before, after: diff.after });
    return toAdminValue(row);
  });
}
