import type { AdminShopResponse, OpeningHours, OrdersAffectedDetails } from '@kape/contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { addClosure, fetchAdminShop, removeClosure, saveOpeningHours } from '../api/admin';
import { manilaDate } from '../lib/time';
import { useStaffCall } from '../staff/useStaffCall';
import { adminErrorMessage, ordersAffected, shopEditConflict } from './adminErrors';
import { formatWhen } from './format';
import { DAY_NAMES, DISPLAY_ORDER, describeDay, hoursProblems, sameHours } from './hoursForm';

export const SHOP_KEY = ['admin', 'shop'] as const;

/** Booked orders that a change would leave outside opening time. They are never cancelled for the manager. */
function AffectedOrders({ orders, children }: { orders: OrdersAffectedDetails['orders']; children: ReactNode }) {
  return (
    <div className="confirm" role="alert">
      <p>
        <strong>
          {orders.length} booked {orders.length === 1 ? 'order falls' : 'orders fall'} outside opening time.
        </strong>{' '}
        They are not cancelled for you. Cancel the ones you cannot serve from <a href="#/orders">Orders</a> (use the reason “Shop closed”), then save again, or save now and deal with them later.
      </p>
      <ul className="order-list-plain">
        {orders.map((order) => (
          <li key={order.publicId}>
            <strong>{order.number}</strong> {order.name} <span className="muted">pickup {formatWhen(order.pickupAt)}</span>
          </li>
        ))}
      </ul>
      {children}
    </div>
  );
}

function HoursEditor({ shop }: { shop: AdminShopResponse }) {
  const call = useStaffCall();
  const queryClient = useQueryClient();
  const [hours, setHours] = useState<OpeningHours[]>(shop.openingHours);
  const [affected, setAffected] = useState<OrdersAffectedDetails['orders'] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const problems = hoursProblems(hours);
  const dirty = !sameHours(hours, shop.openingHours);

  const save = useMutation({
    mutationFn: (confirm: boolean) => call((token) => saveOpeningHours(token, { hours, updatedAt: shop.updatedAt, ...(confirm ? { confirm: true } : {}) })),
    onSuccess: (next) => {
      queryClient.setQueryData(SHOP_KEY, next);
      void queryClient.invalidateQueries({ queryKey: ['shop'] });
      setAffected(null);
      setProblem(null);
      setSaved(true);
    },
    onError: (error) => {
      setSaved(false);
      const orders = ordersAffected(error);
      if (orders) return setAffected(orders);
      const current = shopEditConflict(error);
      if (current) {
        queryClient.setQueryData(SHOP_KEY, current);
        setProblem('The shop settings were changed by someone else while you were editing. The latest is showing. Make your change again.');
        return;
      }
      setProblem(adminErrorMessage(error));
    },
  });

  const change = (weekday: number, patch: Partial<OpeningHours>) => {
    setSaved(false);
    setAffected(null);
    setHours((current) => current.map((day) => (day.weekday === weekday ? { ...day, ...patch } : day)));
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!save.isPending && dirty && Object.keys(problems).length === 0) save.mutate(false);
  };

  return (
    <form className="panel" onSubmit={submit} aria-label="Opening hours" aria-busy={save.isPending}>
      <h2>Opening hours</h2>
      <p className="muted">Customers can pick up from opening time to one slot before closing. A change applies from now on; orders already placed keep their pickup time.</p>
      <table className="table compact hours-table">
        <tbody>
          {DISPLAY_ORDER.map((weekday) => {
            const day = hours.find((entry) => entry.weekday === weekday);
            if (!day) return null;
            return (
              <tr key={weekday} className={day.isClosed ? 'row-off' : undefined}>
                <th scope="row">{DAY_NAMES[weekday]}</th>
                <td>
                  <label className="check">
                    <input type="checkbox" checked={day.isClosed} onChange={(event) => change(weekday, { isClosed: event.target.checked })} />
                    <span>Closed</span>
                  </label>
                </td>
                <td>
                  <input type="time" value={day.opensAt} onChange={(event) => change(weekday, { opensAt: event.target.value })} disabled={day.isClosed} aria-label={`${DAY_NAMES[weekday]} opens`} />
                </td>
                <td>
                  <input type="time" value={day.closesAt} onChange={(event) => change(weekday, { closesAt: event.target.value })} disabled={day.isClosed} aria-label={`${DAY_NAMES[weekday]} closes`} />
                </td>
                <td>
                  {problems[weekday] && (
                    <span className="field-error" role="alert">
                      {problems[weekday]}
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {affected && (
        <AffectedOrders orders={affected}>
          <div className="actions">
            <button type="button" className="btn btn-danger" onClick={() => save.mutate(true)} disabled={save.isPending}>
              {save.isPending ? 'Saving…' : 'Save anyway'}
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setAffected(null)} disabled={save.isPending}>
              Keep editing
            </button>
          </div>
        </AffectedOrders>
      )}

      {problem && (
        <p className="form-error" role="alert">
          {problem}
        </p>
      )}
      {saved && (
        <p className="notice notice-ok" role="status">
          Saved. Customers see the new hours within a minute.
        </p>
      )}

      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={!dirty || save.isPending || Object.keys(problems).length > 0}>
          {save.isPending && !affected ? 'Saving…' : 'Save hours'}
        </button>
        <button type="button" className="btn btn-quiet" onClick={() => { setHours(shop.openingHours); setAffected(null); setProblem(null); setSaved(false); }} disabled={!dirty || save.isPending}>
          Undo changes
        </button>
      </div>
    </form>
  );
}

function Closures({ shop }: { shop: AdminShopResponse }) {
  const call = useStaffCall();
  const queryClient = useQueryClient();
  const today = manilaDate(Date.now());
  const [date, setDate] = useState('');
  const [reason, setReason] = useState('');
  const [affected, setAffected] = useState<OrdersAffectedDetails['orders'] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const done = (next: AdminShopResponse) => {
    queryClient.setQueryData(SHOP_KEY, next);
    void queryClient.invalidateQueries({ queryKey: ['shop'] });
    setProblem(null);
    setAffected(null);
  };

  const add = useMutation({
    mutationFn: (confirm: boolean) => call((token) => addClosure(token, { date, reason, ...(confirm ? { confirm: true } : {}) })),
    onSuccess: (next) => {
      done(next);
      setDate('');
      setReason('');
    },
    onError: (error) => {
      const orders = ordersAffected(error);
      if (orders) return setAffected(orders);
      setProblem(adminErrorMessage(error));
    },
  });

  const remove = useMutation({
    mutationFn: (closureDate: string) => call((token) => removeClosure(token, closureDate)),
    onSuccess: done,
    onError: (error) => setProblem(adminErrorMessage(error)),
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!add.isPending) {
      setAffected(null);
      add.mutate(false);
    }
  };

  return (
    <section className="panel" aria-label="Closures">
      <h2>Closed days</h2>
      <p className="muted">Holidays and other days the shop is shut. Customers cannot pick a time on these days.</p>

      {shop.closures.length === 0 ? (
        <p className="muted">No closures coming up.</p>
      ) : (
        <ul className="value-list">
          {shop.closures.map((closure) => (
            <li key={closure.date} className="value-row">
              <strong>{closure.date}</strong>
              <span>{closure.reason}</span>
              <button type="button" className="btn btn-quiet" onClick={() => remove.mutate(closure.date)} disabled={remove.isPending} aria-label={`Open the shop again on ${closure.date}`}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      <form className="filters" onSubmit={submit} aria-label="Close a day">
        <label className="field">
          <span>Day</span>
          <input type="date" value={date} min={today} onChange={(event) => setDate(event.target.value)} required />
        </label>
        <label className="field">
          <span>Why</span>
          <input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={60} placeholder="Christmas Day" required />
        </label>
        <div className="actions filter-actions">
          <button type="submit" className="btn btn-primary" disabled={add.isPending}>
            {add.isPending && !affected ? 'Closing…' : 'Close this day'}
          </button>
        </div>
      </form>

      {affected && (
        <AffectedOrders orders={affected}>
          <div className="actions">
            <button type="button" className="btn btn-danger" onClick={() => add.mutate(true)} disabled={add.isPending}>
              {add.isPending ? 'Closing…' : 'Close anyway'}
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setAffected(null)} disabled={add.isPending}>
              Not yet
            </button>
          </div>
        </AffectedOrders>
      )}

      {problem && (
        <p className="form-error" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

export function ShopPage() {
  const call = useStaffCall();
  const shop = useQuery({ queryKey: SHOP_KEY, queryFn: ({ signal }) => call((token) => fetchAdminShop(token, signal)) });

  if (shop.isPending) return <p className="muted">Loading the shop…</p>;
  if (shop.isError) {
    return (
      <p className="form-error" role="alert">
        {adminErrorMessage(shop.error)}
      </p>
    );
  }

  const data = shop.data;
  return (
    <>
      <div className="page-head">
        <h1>Hours</h1>
        <p className="muted">When customers can pick up, and the days the shop is closed.</p>
      </div>

      <HoursEditor key={data.updatedAt} shop={data} />
      <Closures shop={data} />

      <section className="panel" aria-label="Shop details">
        <h2>Shop details</h2>
        <dl className="facts">
          <dt>Name</dt>
          <dd>{data.name}</dd>
          <dt>Address</dt>
          <dd>{data.address}</dd>
          <dt>Time zone</dt>
          <dd>{data.timezone}</dd>
          <dt>Order numbers</dt>
          <dd>Start with {data.orderPrefix}</dd>
          <dt>Pickup slots</dt>
          <dd>Every {data.slotMinutes} minutes, at least {data.minLeadMinutes} minutes from now</dd>
          <dt>Weekly hours</dt>
          <dd>{[...data.openingHours].sort((a, b) => ((a.weekday + 6) % 7) - ((b.weekday + 6) % 7)).map(describeDay).join(' · ')}</dd>
        </dl>
        <p className="muted">These details are set by the developer for now.</p>
      </section>
    </>
  );
}
