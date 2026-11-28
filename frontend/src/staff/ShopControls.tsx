import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ShopResponse, StaffMenuResponse } from '@kape/contract';
import { useState, type FormEvent } from 'react';
import { fetchStaffMenu, setAcceptingOrders, updateItem } from '../api/staff';
import { menuQuery, shopQuery } from '../api/queries';
import { parseStock, stepStock } from './stock';
import { staffErrorMessage } from './staffErrors';
import { useStaffCall } from './useStaffCall';

type Notify = (message: string) => void;

/** The banner and button for pausing online orders. Pausing asks twice, because it stops every customer. */
export function PauseOrders({ notify }: { notify: Notify }) {
  const call = useStaffCall();
  const queryClient = useQueryClient();
  const { data: shop } = useQuery({ ...shopQuery, refetchInterval: 15_000 });
  const [asking, setAsking] = useState(false);

  const change = useMutation({
    mutationFn: (accepting: boolean) => call((token) => setAcceptingOrders(token, accepting)),
    onSuccess: ({ acceptingOrders }) => {
      queryClient.setQueryData<ShopResponse>(shopQuery.queryKey, (current) => (current ? { ...current, acceptingOrders } : current));
      setAsking(false);
    },
    onError: (error) => notify(staffErrorMessage(error)),
  });

  if (!shop) return null;

  if (!shop.acceptingOrders) {
    return (
      <div className="banner banner-paused" role="status">
        <p>
          <strong>Online orders are paused.</strong> Customers can see the menu but can't order.
        </p>
        <button type="button" className="btn btn-primary" onClick={() => change.mutate(true)} disabled={change.isPending}>
          {change.isPending ? 'Resuming…' : 'Resume orders'}
        </button>
      </div>
    );
  }

  if (!asking) {
    return (
      <button type="button" className="btn btn-quiet" onClick={() => setAsking(true)}>
        Pause online orders
      </button>
    );
  }

  return (
    <div className="confirm" role="group" aria-label="Pause online orders?">
      <span>Stop customers ordering?</span>
      <button type="button" className="btn btn-danger" onClick={() => change.mutate(false)} disabled={change.isPending}>
        {change.isPending ? 'Pausing…' : 'Yes, pause'}
      </button>
      <button type="button" className="link-btn" onClick={() => setAsking(false)} disabled={change.isPending}>
        Keep taking orders
      </button>
    </div>
  );
}

const STAFF_MENU_KEY = ['staff-menu'] as const;

type StaffMenuItem = StaffMenuResponse['items'][number];

/** The count of one item: − and + to follow the tray through the day, "Set" to start or correct it, and a way to stop counting. */
function StockControl({ item, busy, onChange }: { item: StaffMenuItem; busy: boolean; onChange: (stockQuantity: number | null) => void }) {
  const [setting, setSetting] = useState(false);
  const [text, setText] = useState('');
  const [bad, setBad] = useState(false);

  const open = () => {
    setText(item.stockQuantity === null ? '' : String(item.stockQuantity));
    setBad(false);
    setSetting(true);
  };
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = parseStock(text);
    if (value === null) return setBad(true);
    setSetting(false);
    onChange(value);
  };

  if (setting) {
    return (
      <form className="stock" onSubmit={save} aria-label={`Set how many ${item.name} are left`}>
        <input value={text} onChange={(event) => setText(event.target.value)} inputMode="numeric" aria-label={`How many ${item.name} are left`} aria-invalid={bad} autoFocus />
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Save
        </button>
        <button type="button" className="link-btn" onClick={() => setSetting(false)}>
          Cancel
        </button>
        {bad && (
          <span className="stock-bad" role="alert">
            0 to 999
          </span>
        )}
      </form>
    );
  }

  if (item.stockQuantity === null) {
    return (
      <button type="button" className="link-btn" onClick={open} disabled={busy}>
        Count stock
      </button>
    );
  }

  const count = item.stockQuantity;
  return (
    <span className="stock">
      <button type="button" className="btn btn-quiet stock-step" onClick={() => onChange(stepStock(count, -1))} disabled={busy || count === 0} aria-label={`One fewer ${item.name}`}>
        −
      </button>
      <strong className={count === 0 ? 'stock-count stock-none' : 'stock-count'} aria-label={`${count} ${item.name} left`}>
        {count}
      </strong>
      <button type="button" className="btn btn-quiet stock-step" onClick={() => onChange(stepStock(count, 1))} disabled={busy || count >= 999} aria-label={`One more ${item.name}`}>
        +
      </button>
      <button type="button" className="link-btn" onClick={open} disabled={busy}>
        Set
      </button>
      <button type="button" className="link-btn" onClick={() => onChange(null)} disabled={busy}>
        Stop counting
      </button>
    </span>
  );
}

/**
 * Every item on the menu, with a switch for "sold out today" so the bar can stop a drink the moment the milk runs out,
 * and a count for things like pastries, which goes down with each order and sells out at 0.
 */
export function SoldOutPanel({ notify }: { notify: Notify }) {
  const call = useStaffCall();
  const queryClient = useQueryClient();
  const { data: menu } = useQuery({ queryKey: STAFF_MENU_KEY, queryFn: ({ signal }) => call((token) => fetchStaffMenu(token, signal)), refetchInterval: 30_000 });

  const change = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: { isSoldOut?: boolean; stockQuantity?: number | null } }) => call((token) => updateItem(token, id, patch)),
    onSuccess: ({ id, isSoldOut, stockQuantity }) => {
      queryClient.setQueryData<StaffMenuResponse>(STAFF_MENU_KEY, (current) => (current ? { ...current, items: current.items.map((item) => (item.id === id ? { ...item, isSoldOut, stockQuantity } : item)) } : current));
      // Customers read the same item from the public menu, so make that look again too.
      void queryClient.invalidateQueries({ queryKey: menuQuery.queryKey });
    },
    onError: (error) => notify(staffErrorMessage(error)),
  });

  if (!menu) return null;
  const out = (item: StaffMenuItem) => item.isSoldOut || item.stockQuantity === 0;
  const soldOutCount = menu.items.filter(out).length;

  return (
    <details className="panel">
      <summary>
        Menu
        <span className="panel-count">{soldOutCount === 0 ? 'everything available' : `${soldOutCount} sold out`}</span>
      </summary>
      <div className="panel-body">
        {menu.groups.map((group) => (
          <section key={group.id} aria-label={group.name}>
            <h3>{group.name}</h3>
            <ul>
              {menu.items
                .filter((item) => item.groupId === group.id)
                .map((item) => {
                  const busy = change.isPending && change.variables?.id === item.id;
                  return (
                    <li key={item.id} className={out(item) ? 'is-out' : undefined}>
                      <span>{item.name}</span>
                      <span className="item-controls">
                        <StockControl item={item} busy={busy} onChange={(stockQuantity) => change.mutate({ id: item.id, patch: { stockQuantity } })} />
                        <button
                          type="button"
                          className={item.isSoldOut ? 'btn btn-quiet' : 'btn btn-danger-quiet'}
                          aria-pressed={item.isSoldOut}
                          onClick={() => change.mutate({ id: item.id, patch: { isSoldOut: !item.isSoldOut } })}
                          disabled={busy}
                        >
                          {item.isSoldOut ? 'Sold out · put back' : 'Mark sold out'}
                        </button>
                      </span>
                    </li>
                  );
                })}
            </ul>
          </section>
        ))}
      </div>
    </details>
  );
}
