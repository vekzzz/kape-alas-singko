import { AUDIT_ENTITIES, type AuditEntity, type AuditEntry } from '@kape/contract';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { fetchAdminStaff, fetchAudit } from '../api/admin';
import { useStaffCall } from '../staff/useStaffCall';
import { adminErrorMessage } from './adminErrors';
import { describeChange, formatWhen } from './format';
import { STAFF_KEY } from './StaffPage';

const ENTITY_LABELS: Record<AuditEntity, string> = {
  staff: 'Staff account',
  menu_item: 'Menu item',
  menu_group: 'Menu group',
  option_group: 'Option group',
  option_value: 'Option',
  shop: 'Shop',
  opening_hours: 'Opening hours',
  closure: 'Closure',
  order: 'Order',
};

const ACTION_LABELS: Record<AuditEntry['action'], string> = {
  create: 'created',
  update: 'changed',
  delete: 'deleted',
  archive: 'archived',
  restore: 'restored',
  move: 'moved',
  reset_password: 'reset the password of',
  change_password: 'changed their own password',
  unpay: 'cleared the payment on',
};

export function AuditPage() {
  const call = useStaffCall();
  const [staffId, setStaffId] = useState('');
  const [entity, setEntity] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const people = useQuery({ queryKey: STAFF_KEY, queryFn: ({ signal }) => call((token) => fetchAdminStaff(token, signal)) });
  const names = useMemo(() => new Map((people.data?.staff ?? []).map((member) => [String(member.id), member.name])), [people.data]);

  const filters = { staffId: staffId ? Number(staffId) : undefined, entity: entity ? (entity as AuditEntity) : undefined, from: from || undefined, to: to || undefined };
  const audit = useInfiniteQuery({
    queryKey: ['admin', 'audit', filters],
    queryFn: ({ pageParam, signal }) => call((token) => fetchAudit(token, { ...filters, cursor: pageParam }, signal)),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

  const entries = audit.data?.pages.flatMap((page) => page.entries) ?? [];

  const subject = (entry: AuditEntry) => {
    const label = ENTITY_LABELS[entry.entity].toLowerCase();
    if (entry.entity === 'staff') return `${label} ${names.get(entry.entityId) ?? `#${entry.entityId}`}`;
    if (entry.entity === 'shop') return label;
    return `${label} ${entry.entityId}`;
  };

  return (
    <>
      <div className="page-head">
        <h1>Changes</h1>
        <p className="muted">Everything a person changed in the admin or on the board, newest first. It is kept for good and cannot be edited.</p>
      </div>

      <form className="filters" aria-label="Filter the changes" onSubmit={(event) => event.preventDefault()}>
        <label className="field">
          <span>Who</span>
          <select value={staffId} onChange={(event) => setStaffId(event.target.value)}>
            <option value="">Anyone</option>
            {(people.data?.staff ?? []).map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>What</span>
          <select value={entity} onChange={(event) => setEntity(event.target.value)}>
            <option value="">Anything</option>
            {AUDIT_ENTITIES.map((value) => (
              <option key={value} value={value}>
                {ENTITY_LABELS[value]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>From</span>
          <input type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <label className="field">
          <span>To</span>
          <input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} />
        </label>
      </form>

      {audit.isPending && <p className="muted">Loading changes…</p>}
      {audit.isError && (
        <p className="form-error" role="alert">
          {adminErrorMessage(audit.error)}
        </p>
      )}
      {audit.data && entries.length === 0 && <p className="muted">Nothing matches.</p>}

      {entries.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Who</th>
                <th scope="col">What happened</th>
                <th scope="col">Details</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.id}>
                  <td className="nowrap">{formatWhen(entry.at)}</td>
                  <td>{entry.staff.name}</td>
                  <td>
                    {ACTION_LABELS[entry.action]} <strong>{subject(entry)}</strong>
                  </td>
                  <td className="muted">{describeChange(entry.before, entry.after)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {audit.hasNextPage && (
        <button type="button" className="btn btn-quiet" onClick={() => void audit.fetchNextPage()} disabled={audit.isFetchingNextPage}>
          {audit.isFetchingNextPage ? 'Loading…' : 'Show older changes'}
        </button>
      )}
    </>
  );
}
