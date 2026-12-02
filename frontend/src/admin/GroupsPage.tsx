import { type AdminMenuGroup, type AdminMenuResponse, type AdminOptionGroup, type AdminOptionValue, type MenuOrder } from '@kape/contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { createMenuGroup, fetchAdminMenu, moveMenuGroup, updateMenuGroup, updateOptionValue } from '../api/admin';
import { useStaffCall } from '../staff/useStaffCall';
import { adminErrorMessage, groupEditConflict, itemsInTheWay, valueEditConflict } from './adminErrors';
import { formatCentavos } from './format';
import { parsePesos, pesosText } from './itemForm';
import { MENU_KEY } from './MenuPage';

function useMenuCache() {
  const queryClient = useQueryClient();
  const update = (change: (current: AdminMenuResponse) => AdminMenuResponse) => queryClient.setQueryData<AdminMenuResponse>(MENU_KEY, (current) => current && change(current));
  return {
    replaceGroup: (group: AdminMenuGroup) =>
      update((current) => ({ ...current, groups: current.groups.some((existing) => existing.id === group.id) ? current.groups.map((existing) => (existing.id === group.id ? group : existing)) : [...current.groups, group] })),
    replaceGroups: (groups: AdminMenuGroup[]) => update((current) => ({ ...current, groups })),
    replaceValue: (value: AdminOptionValue) =>
      update((current) => ({ ...current, optionGroups: current.optionGroups.map((group) => ({ ...group, values: group.values.map((existing) => (existing.id === value.id ? value : existing)) })) })),
    refresh: () => queryClient.invalidateQueries({ queryKey: MENU_KEY }),
  };
}

type GroupFormProps = {
  heading: string;
  initial: { name: string; tagline: string };
  saveLabel: string;
  busy: boolean;
  problem: string | null;
  onSave: (values: { name: string; tagline: string }) => void;
  onCancel: () => void;
};

function GroupForm({ heading, initial, saveLabel, busy, problem, onSave, onCancel }: GroupFormProps) {
  const [name, setName] = useState(initial.name);
  const [tagline, setTagline] = useState(initial.tagline);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!busy) onSave({ name, tagline });
  };

  return (
    <form className="panel form-grid" onSubmit={submit} aria-label={heading} aria-busy={busy}>
      <h2>{heading}</h2>
      <label className="field">
        <span>Name</span>
        <input value={name} onChange={(event) => setName(event.target.value)} autoFocus />
      </label>
      <label className="field">
        <span>A line about it</span>
        <input value={tagline} onChange={(event) => setTagline(event.target.value)} />
      </label>
      {problem && (
        <p className="form-error" role="alert">
          {problem}
        </p>
      )}
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Saving…' : saveLabel}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function NewGroup() {
  const call = useStaffCall();
  const cache = useMenuCache();
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: (values: { name: string; tagline: string }) => call((token) => createMenuGroup(token, values)),
    onSuccess: (group) => {
      cache.replaceGroup(group);
      void cache.refresh();
      setOpen(false);
      setProblem(null);
    },
    onError: (error) => setProblem(adminErrorMessage(error)),
  });

  if (!open) {
    return (
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
        Add a group
      </button>
    );
  }
  return <GroupForm heading="Add a group" initial={{ name: '', tagline: '' }} saveLabel="Add the group" busy={create.isPending} problem={problem} onSave={(values) => create.mutate(values)} onCancel={() => setOpen(false)} />;
}

function GroupRow({ group }: { group: AdminMenuGroup }) {
  const call = useStaffCall();
  const cache = useMenuCache();
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (patch: Parameters<typeof updateMenuGroup>[2]) => call((token) => updateMenuGroup(token, group.id, patch)),
    onSuccess: (saved) => {
      cache.replaceGroup(saved);
      void cache.refresh();
      setEditing(false);
      setProblem(null);
    },
    onError: (error) => {
      const current = groupEditConflict(error);
      if (current) {
        cache.replaceGroup(current);
        setEditing(false);
        setProblem(`${current.name} was changed by someone else while you were editing. The latest is showing. Make your change again.`);
        return;
      }
      const inTheWay = itemsInTheWay(error);
      setProblem(inTheWay.length > 0 ? `${adminErrorMessage(error)} Still on the menu: ${inTheWay.join(', ')}.` : adminErrorMessage(error));
    },
  });

  if (editing) {
    return (
      <li>
        <GroupForm
          heading={`Edit ${group.name}`}
          initial={{ name: group.name, tagline: group.tagline }}
          saveLabel="Save changes"
          busy={save.isPending}
          problem={problem}
          onSave={(values) => save.mutate({ ...values, updatedAt: group.updatedAt })}
          onCancel={() => {
            setEditing(false);
            setProblem(null);
          }}
        />
      </li>
    );
  }

  return (
    <li className={group.isActive ? 'menu-row' : 'menu-row menu-row-off'}>
      <div className="menu-row-main menu-row-plain">
        <div>
          <strong>{group.name}</strong>
          {!group.isActive && <span className="tag tag-off"> Archived</span>}
          <div className="muted">{group.tagline}</div>
        </div>
      </div>
      {problem && (
        <p className="form-error" role="alert">
          {problem}
        </p>
      )}
      <div className="actions">
        {group.isActive ? (
          <>
            <button type="button" className="btn btn-quiet" onClick={() => setEditing(true)} disabled={save.isPending}>
              Edit
            </button>
            <button type="button" className="btn btn-danger-quiet" onClick={() => save.mutate({ isActive: false, updatedAt: group.updatedAt })} disabled={save.isPending}>
              {save.isPending ? 'Archiving…' : 'Archive'}
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-quiet" onClick={() => save.mutate({ isActive: true, updatedAt: group.updatedAt })} disabled={save.isPending}>
            {save.isPending ? 'Restoring…' : 'Restore to the menu'}
          </button>
        )}
      </div>
    </li>
  );
}

const ORDER_TITLES: Record<MenuOrder, { title: string; when: string }> = {
  morning: { title: 'Morning order', when: 'Before 11 AM and after 6 PM' },
  afternoon: { title: 'Afternoon order', when: '11 AM to 6 PM' },
};

/** The order customers see the groups in. The two lists are separate: the cold bar can come first after eleven. */
function GroupOrder({ list, groups }: { list: MenuOrder; groups: AdminMenuGroup[] }) {
  const call = useStaffCall();
  const cache = useMenuCache();
  const [problem, setProblem] = useState<string | null>(null);
  const ordered = groups.filter((group) => group.isActive).sort((a, b) => (list === 'morning' ? a.morningPosition - b.morningPosition : a.afternoonPosition - b.afternoonPosition));

  const move = useMutation({
    mutationFn: (vars: { id: string; direction: 'up' | 'down' }) => call((token) => moveMenuGroup(token, vars.id, vars.direction, list)),
    onSuccess: ({ groups: next }) => {
      cache.replaceGroups(next);
      setProblem(null);
    },
    onError: (error) => setProblem(adminErrorMessage(error)),
  });

  return (
    <section className="panel" aria-label={ORDER_TITLES[list].title}>
      <h2>{ORDER_TITLES[list].title}</h2>
      <p className="muted">{ORDER_TITLES[list].when}</p>
      <ol className="order-list">
        {ordered.map((group, index) => (
          <li key={group.id}>
            <span>{group.name}</span>
            <span className="actions">
              <button type="button" className="btn btn-quiet btn-icon" onClick={() => move.mutate({ id: group.id, direction: 'up' })} disabled={move.isPending || index === 0} aria-label={`Move ${group.name} up in the ${list} order`}>
                ↑
              </button>
              <button
                type="button"
                className="btn btn-quiet btn-icon"
                onClick={() => move.mutate({ id: group.id, direction: 'down' })}
                disabled={move.isPending || index === ordered.length - 1}
                aria-label={`Move ${group.name} down in the ${list} order`}
              >
                ↓
              </button>
            </span>
          </li>
        ))}
      </ol>
      {problem && (
        <p className="form-error" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

function ValueRow({ group, value }: { group: AdminOptionGroup; value: AdminOptionValue }) {
  const call = useStaffCall();
  const cache = useMenuCache();
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(value.label);
  const [price, setPrice] = useState(pesosText(value.priceDeltaCentavos));
  const [problem, setProblem] = useState<string | null>(null);
  const [priceError, setPriceError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (patch: Parameters<typeof updateOptionValue>[2]) => call((token) => updateOptionValue(token, value.id, patch)),
    onSuccess: (saved) => {
      cache.replaceValue(saved);
      void cache.refresh();
      setEditing(false);
      setProblem(null);
    },
    onError: (error) => {
      const current = valueEditConflict(error);
      if (current) {
        cache.replaceValue(current);
        setEditing(false);
        setProblem(`${current.label} was changed by someone else while you were editing. The latest is showing. Make your change again.`);
      } else {
        setProblem(adminErrorMessage(error));
      }
    },
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (save.isPending) return;
    const centavos = parsePesos(price);
    if (centavos === null) return setPriceError('Enter a price like 40 or 40.50');
    setPriceError(null);
    save.mutate({ label, priceDeltaCentavos: centavos, updatedAt: value.updatedAt });
  };

  if (editing) {
    return (
      <li>
        <form className="value-form" onSubmit={submit} aria-label={`Edit ${value.label}`} aria-busy={save.isPending}>
          <label className="field">
            <span>Name</span>
            <input value={label} onChange={(event) => setLabel(event.target.value)} autoFocus />
          </label>
          <label className="field">
            <span>Extra price (₱)</span>
            <input value={price} onChange={(event) => setPrice(event.target.value)} inputMode="decimal" />
            {priceError && (
              <span className="field-error" role="alert">
                {priceError}
              </span>
            )}
          </label>
          <div className="actions">
            <button type="submit" className="btn btn-primary" disabled={save.isPending}>
              {save.isPending ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => {
                setEditing(false);
                setLabel(value.label);
                setPrice(pesosText(value.priceDeltaCentavos));
                setProblem(null);
                setPriceError(null);
              }}
              disabled={save.isPending}
            >
              Cancel
            </button>
          </div>
          {problem && (
            <p className="form-error" role="alert">
              {problem}
            </p>
          )}
        </form>
      </li>
    );
  }

  return (
    <li className="value-row">
      <span>
        {value.label} <span className="muted">{group.kind === 'toggle' && value.priceDeltaCentavos === 0 ? 'off' : ''}</span>
      </span>
      <strong>{value.priceDeltaCentavos > 0 ? `+${formatCentavos(value.priceDeltaCentavos)}` : 'no extra charge'}</strong>
      <button type="button" className="btn btn-quiet" onClick={() => setEditing(true)} aria-label={`Edit ${value.label} in ${group.label}`}>
        Edit
      </button>
      {problem && (
        <p className="form-error value-problem" role="alert">
          {problem}
        </p>
      )}
    </li>
  );
}

export function GroupsPage() {
  const call = useStaffCall();
  const menu = useQuery({ queryKey: MENU_KEY, queryFn: ({ signal }) => call((token) => fetchAdminMenu(token, signal)) });

  if (menu.isPending) return <p className="muted">Loading the menu…</p>;
  if (menu.isError) {
    return (
      <p className="form-error" role="alert">
        {adminErrorMessage(menu.error)}
      </p>
    );
  }

  const { groups, optionGroups } = menu.data;
  const active = groups.filter((group) => group.isActive).sort((a, b) => a.morningPosition - b.morningPosition);
  const archived = groups.filter((group) => !group.isActive);

  return (
    <>
      <div className="page-head">
        <h1>Groups &amp; prices</h1>
        <p className="muted">The sections of the menu, the order customers see them in, and what each extra costs.</p>
      </div>

      <section className="menu-group" aria-label="Menu groups">
        <h2>Menu groups</h2>
        <NewGroup />
        <ul className="menu-list">
          {active.map((group) => (
            <GroupRow key={group.id} group={group} />
          ))}
        </ul>
        {archived.length > 0 && (
          <>
            <h2>Archived</h2>
            <p className="muted">A group can only be archived once all its items are. Restoring puts it at the end of both orders.</p>
            <ul className="menu-list">
              {archived.map((group) => (
                <GroupRow key={group.id} group={group} />
              ))}
            </ul>
          </>
        )}
      </section>

      <div className="two-up">
        <GroupOrder list="morning" groups={groups} />
        <GroupOrder list="afternoon" groups={groups} />
      </div>

      <section className="menu-group" aria-label="Extras and their prices">
        <h2>Extras and their prices</h2>
        <p className="muted">
          A price change reaches checkout straight away and customers' screens within a minute. Past orders keep what they paid. Names show on receipts and on the board; the wording on the customer's own form is fixed.
        </p>
        {optionGroups.map((group) => (
          <div key={group.id} className="panel">
            <h2>{group.label}</h2>
            <ul className="value-list">
              {group.values.map((value) => (
                <ValueRow key={value.id} group={group} value={value} />
              ))}
            </ul>
          </div>
        ))}
      </section>
    </>
  );
}
