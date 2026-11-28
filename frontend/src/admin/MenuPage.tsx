import { ITEM_LOOKS, type AdminMenuItem, type AdminMenuResponse } from '@kape/contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { createMenuItem, fetchAdminMenu, moveMenuItem, updateMenuItem } from '../api/admin';
import { useStaffCall } from '../staff/useStaffCall';
import { adminErrorMessage, itemEditConflict } from './adminErrors';
import { formatCentavos } from './format';
import { emptyForm, formFromItem, type ItemForm } from './itemForm';
import { ItemEditor } from './ItemEditor';

export const MENU_KEY = ['admin', 'menu'] as const;

type EditorProps = { menu: AdminMenuResponse; onChanged: (item: AdminMenuItem) => void };

function Swatch({ item }: { item: AdminMenuItem }) {
  const label = ITEM_LOOKS.find((look) => look.id === item.look)?.label ?? 'Custom colours';
  return <span className="swatch" style={{ background: item.stageBackground }} role="img" aria-label={label} title={label}><span style={{ background: item.tone }} /></span>;
}

type RowProps = EditorProps & {
  item: AdminMenuItem;
  position: { first: boolean; last: boolean } | null;
  onMoved: (items: AdminMenuItem[]) => void;
};

function ItemRow({ menu, item, position, onChanged, onMoved }: RowProps) {
  const call = useStaffCall();
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (request: Parameters<typeof updateMenuItem>[2]) => call((token) => updateMenuItem(token, item.id, request)),
    onSuccess: (saved) => {
      onChanged(saved);
      setEditing(false);
      setProblem(null);
    },
    onError: (error) => {
      const current = itemEditConflict(error);
      if (current) {
        onChanged(current);
        setEditing(false);
        setProblem(`${current.name} was changed by someone else while you were editing. The latest is showing. Make your change again.`);
      } else {
        setProblem(adminErrorMessage(error));
      }
    },
  });

  const move = useMutation({
    mutationFn: (direction: 'up' | 'down') => call((token) => moveMenuItem(token, item.id, direction)),
    onSuccess: ({ items }) => {
      onMoved(items);
      setProblem(null);
    },
    onError: (error) => setProblem(adminErrorMessage(error)),
  });

  const busy = save.isPending || move.isPending;

  if (editing) {
    return (
      <li>
        <ItemEditor
          menu={menu}
          initial={formFromItem(item)}
          heading={`Edit ${item.name}`}
          saveLabel="Save changes"
          busy={save.isPending}
          problem={problem}
          // The count moves with every sale, so an edit only touches it when the manager changed the field.
          onSave={({ stockQuantity, ...request }) => save.mutate({ ...request, ...((stockQuantity ?? null) !== item.stockQuantity ? { stockQuantity } : {}), updatedAt: item.updatedAt })}
          onCancel={() => {
            setEditing(false);
            setProblem(null);
          }}
        />
      </li>
    );
  }

  return (
    <li className={item.isActive ? 'menu-row' : 'menu-row menu-row-off'}>
      <div className="menu-row-main">
        <Swatch item={item} />
        <div>
          <strong>{item.name}</strong>
          {item.isSoldOut && <span className="tag tag-off"> Sold out</span>}
          {item.stockQuantity !== null && <span className={item.stockQuantity === 0 ? 'tag tag-off' : 'tag'}> {item.stockQuantity === 0 ? 'None left' : `${item.stockQuantity} left`}</span>}
          {item.note && <span className="tag"> {item.note}</span>}
          <div className="muted">{item.description}</div>
        </div>
        <strong className="menu-price">{formatCentavos(item.basePriceCentavos)}</strong>
      </div>

      {problem && (
        <p className="form-error" role="alert">
          {problem}
        </p>
      )}

      <div className="actions">
        {item.isActive ? (
          <>
            <button type="button" className="btn btn-quiet" onClick={() => setEditing(true)} disabled={busy}>
              Edit
            </button>
            {position && (
              <>
                <button type="button" className="btn btn-quiet btn-icon" onClick={() => move.mutate('up')} disabled={busy || position.first} aria-label={`Move ${item.name} up`}>
                  ↑
                </button>
                <button type="button" className="btn btn-quiet btn-icon" onClick={() => move.mutate('down')} disabled={busy || position.last} aria-label={`Move ${item.name} down`}>
                  ↓
                </button>
              </>
            )}
            <button type="button" className="btn btn-danger-quiet" onClick={() => save.mutate({ isActive: false, updatedAt: item.updatedAt })} disabled={busy}>
              {save.isPending ? 'Archiving…' : 'Archive'}
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-quiet" onClick={() => save.mutate({ isActive: true, updatedAt: item.updatedAt })} disabled={busy}>
            {save.isPending ? 'Restoring…' : 'Restore to the menu'}
          </button>
        )}
      </div>
    </li>
  );
}

function NewItem({ menu, onCreated }: { menu: AdminMenuResponse; onCreated: (item: AdminMenuItem) => void }) {
  const call = useStaffCall();
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const firstGroup = menu.groups.filter((group) => group.isActive).sort((a, b) => a.morningPosition - b.morningPosition)[0]?.id ?? '';
  const initial: ItemForm = emptyForm(firstGroup);

  const create = useMutation({
    mutationFn: (request: Parameters<typeof createMenuItem>[1]) => call((token) => createMenuItem(token, request)),
    onSuccess: (created) => {
      onCreated(created);
      setOpen(false);
      setProblem(null);
    },
    onError: (error) => setProblem(adminErrorMessage(error)),
  });

  if (!open) {
    return (
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
        Add an item
      </button>
    );
  }
  return (
    <ItemEditor menu={menu} initial={initial} heading="Add an item" saveLabel="Add to the menu" busy={create.isPending} problem={problem} onSave={(request) => create.mutate(request)} onCancel={() => setOpen(false)} />
  );
}

export function MenuPage() {
  const call = useStaffCall();
  const queryClient = useQueryClient();
  const menu = useQuery({ queryKey: MENU_KEY, queryFn: ({ signal }) => call((token) => fetchAdminMenu(token, signal)) });

  const update = (change: (current: AdminMenuResponse) => AdminMenuResponse) => queryClient.setQueryData<AdminMenuResponse>(MENU_KEY, (current) => current && change(current));
  const replaceItem = (item: AdminMenuItem) =>
    update((current) => ({ ...current, items: current.items.some((existing) => existing.id === item.id) ? current.items.map((existing) => (existing.id === item.id ? item : existing)) : [...current.items, item] }));
  /** An item that was archived or restored moves between the lists, so the whole group is reordered from the server's answer. */
  const replaceGroup = (items: AdminMenuItem[]) => {
    const groupId = items[0]?.groupId;
    if (groupId) update((current) => ({ ...current, items: [...current.items.filter((existing) => existing.groupId !== groupId), ...items] }));
  };
  const refresh = (item: AdminMenuItem) => {
    replaceItem(item);
    void queryClient.invalidateQueries({ queryKey: MENU_KEY });
  };

  if (menu.isPending) return <p className="muted">Loading the menu…</p>;
  if (menu.isError) {
    return (
      <p className="form-error" role="alert">
        {adminErrorMessage(menu.error)}
      </p>
    );
  }

  const data = menu.data;
  const groups = data.groups.filter((group) => group.isActive).sort((a, b) => a.morningPosition - b.morningPosition);
  const byGroup = (groupId: string, active: boolean) =>
    data.items.filter((item) => item.groupId === groupId && item.isActive === active).sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const archived = data.groups.flatMap((group) => byGroup(group.id, false));

  return (
    <>
      <div className="page-head">
        <h1>Menu</h1>
        <p className="muted">What customers can order. Changes reach their screens within a minute, and checkout uses them straight away. Past orders keep the name and price they were bought at.</p>
      </div>

      <NewItem menu={data} onCreated={refresh} />

      {groups.map((group) => {
        const items = byGroup(group.id, true);
        return (
          <section key={group.id} className="menu-group" aria-label={group.name}>
            <h2>
              {group.name} <span className="muted">{items.length}</span>
            </h2>
            {items.length === 0 ? (
              <p className="muted">Nothing here yet.</p>
            ) : (
              <ul className="menu-list">
                {items.map((item, index) => (
                  <ItemRow key={item.id} menu={data} item={item} position={{ first: index === 0, last: index === items.length - 1 }} onChanged={refresh} onMoved={replaceGroup} />
                ))}
              </ul>
            )}
          </section>
        );
      })}

      {archived.length > 0 && (
        <section className="menu-group" aria-label="Archived">
          <h2>
            Archived <span className="muted">{archived.length}</span>
          </h2>
          <p className="muted">Hidden from customers. Restoring puts an item back at the end of its group.</p>
          <ul className="menu-list">
            {archived.map((item) => (
              <ItemRow key={item.id} menu={data} item={item} position={null} onChanged={refresh} onMoved={replaceGroup} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
