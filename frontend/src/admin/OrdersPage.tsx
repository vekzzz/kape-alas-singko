import { CANCEL_REASONS, ORDER_STATUSES, type AdminOrder, type AdminOrdersQuery, type CancelReason, type OrderStatus, type StaffOrder } from '@kape/contract';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { clearOrderPayment, fetchAdminOrder, fetchAdminOrders, fetchCustomer } from '../api/admin';
import { moveOrder } from '../api/staff';
import { manilaDate } from '../lib/time';
import { STATUS_LABELS } from '../staff/boardData';
import { staffErrorMessage } from '../staff/staffErrors';
import { useStaffCall } from '../staff/useStaffCall';
import { adminErrorMessage } from './adminErrors';
import { formatCentavos, formatWhen } from './format';

export const REASON_LABELS: Record<CancelReason, string> = {
  sold_out: 'We ran out',
  customer_request: 'Customer asked',
  no_show: 'No-show',
  shop_closed: 'Shop closed',
  other: 'Other',
};

const PAYMENT_LABELS = { cash: 'Cash', gcash: 'GCash' } as const;
const CANCELLABLE: OrderStatus[] = ['received', 'preparing', 'ready'];

type Filters = { from: string; to: string; status: string; paid: string; type: string; q: string };

function today(): string {
  return manilaDate(Date.now());
}

const defaultFilters = (): Filters => ({ from: today(), to: today(), status: '', paid: '', type: '', q: '' });

/** Only the filters that are set, in the shape the API takes. */
export function toQuery(filters: Filters): AdminOrdersQuery {
  return {
    from: filters.from || undefined,
    to: filters.to || undefined,
    status: (filters.status || undefined) as AdminOrdersQuery['status'],
    paid: (filters.paid || undefined) as AdminOrdersQuery['paid'],
    type: (filters.type || undefined) as AdminOrdersQuery['type'],
    q: filters.q.trim() || undefined,
  };
}

function StatusTag({ order }: { order: Pick<StaffOrder, 'status'> }) {
  return <span className={`tag status-${order.status}`}>{STATUS_LABELS[order.status]}</span>;
}

function summary(order: StaffOrder): string {
  return order.lines.map((line) => `${line.quantity}× ${line.itemName}`).join(', ');
}

type DetailProps = { publicId: string; onPhone: (phone: string) => void };

function OrderDetail({ publicId, onPhone }: DetailProps) {
  const call = useStaffCall();
  const queryClient = useQueryClient();
  const [reason, setReason] = useState<CancelReason>('other');
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const detail = useQuery({ queryKey: ['admin', 'order', publicId], queryFn: ({ signal }) => call((token) => fetchAdminOrder(token, publicId, signal)) });

  const changed = () => {
    setProblem(null);
    setConfirming(false);
    void queryClient.invalidateQueries({ queryKey: ['admin', 'orders'] });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'order', publicId] });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'today'] });
  };

  const cancel = useMutation({
    mutationFn: (order: AdminOrder) => call((token) => moveOrder(token, publicId, { from: order.status, to: 'cancelled', reason })),
    onSuccess: changed,
    onError: (error) => {
      setProblem(staffErrorMessage(error));
      setConfirming(false);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'order', publicId] });
    },
  });

  const unpay = useMutation({
    mutationFn: () => call((token) => clearOrderPayment(token, publicId)),
    onSuccess: changed,
    onError: (error) => setProblem(adminErrorMessage(error)),
  });

  if (detail.isPending) return <p className="muted">Loading the order…</p>;
  if (detail.isError) {
    return (
      <p className="form-error" role="alert">
        {adminErrorMessage(detail.error)}
      </p>
    );
  }

  const order = detail.data;
  const busy = cancel.isPending || unpay.isPending;
  return (
    <div className="order-detail">
      <ul className="order-lines">
        {order.lines.map((line, index) => (
          <li key={index}>
            <span>
              {line.quantity}× {line.itemName}
              {line.optionLabels.length > 0 && <span className="muted"> · {line.optionLabels.join(', ')}</span>}
              {line.note && <span className="muted"> · “{line.note}”</span>}
            </span>
            <span>{formatCentavos(line.lineTotalCentavos)}</span>
          </li>
        ))}
        <li className="order-total">
          <strong>Total</strong>
          <strong>{formatCentavos(order.totalCentavos)}</strong>
        </li>
      </ul>

      <dl className="facts">
        <dt>Type</dt>
        <dd>{order.orderType === 'dine-in' ? 'Dine in' : 'Take out'}</dd>
        <dt>Pickup</dt>
        <dd>{formatWhen(order.pickupAt)}</dd>
        <dt>Placed</dt>
        <dd>{formatWhen(order.placedAt)}</dd>
        <dt>Phone</dt>
        <dd>
          {order.phone ? (
            <>
              {order.phone}{' '}
              <button type="button" className="link-btn" onClick={() => onPhone(order.phone ?? '')}>
                Orders from this number
              </button>
            </>
          ) : (
            <span className="muted">none, or cleared after 30 days</span>
          )}
        </dd>
        <dt>Payment</dt>
        <dd>{order.paymentMethod && order.paidAt ? `${PAYMENT_LABELS[order.paymentMethod]}, ${formatWhen(order.paidAt)}` : 'Not paid'}</dd>
        {order.cancelReason && (
          <>
            <dt>Cancelled</dt>
            <dd>{REASON_LABELS[order.cancelReason]}</dd>
          </>
        )}
      </dl>

      <h3>History</h3>
      <ol className="history">
        {order.events.map((event, index) => (
          <li key={index}>
            <strong>{STATUS_LABELS[event.status]}</strong> <span className="muted">{formatWhen(event.at)} · {event.actor === 'staff' ? (event.staffName ?? 'staff') : event.actor}</span>
          </li>
        ))}
      </ol>

      {problem && (
        <p className="form-error" role="alert">
          {problem}
        </p>
      )}

      <div className="actions">
        {order.paymentMethod && (
          <button type="button" className="btn btn-quiet" onClick={() => unpay.mutate()} disabled={busy}>
            {unpay.isPending ? 'Clearing…' : 'Mark as not paid'}
          </button>
        )}
        {CANCELLABLE.includes(order.status) && !confirming && (
          <button type="button" className="btn btn-danger-quiet" onClick={() => setConfirming(true)} disabled={busy}>
            Cancel this order
          </button>
        )}
      </div>

      {confirming && (
        <div className="confirm" role="alert">
          <label className="field">
            <span>Why is it being cancelled?</span>
            <select value={reason} onChange={(event) => setReason(event.target.value as CancelReason)}>
              {CANCEL_REASONS.map((value) => (
                <option key={value} value={value}>
                  {REASON_LABELS[value]}
                </option>
              ))}
            </select>
          </label>
          <p className="muted">The customer sees the reason, and any counted items go back on the count. A collected order cannot be cancelled.</p>
          <div className="actions">
            <button type="button" className="btn btn-danger" onClick={() => cancel.mutate(order)} disabled={busy}>
              {cancel.isPending ? 'Cancelling…' : `Yes, cancel ${order.number}`}
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setConfirming(false)} disabled={busy}>
              Keep it
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function OrderRow({ order, onPhone }: { order: StaffOrder; onPhone: (phone: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="order-row">
      <div className="order-row-main">
        <strong className="order-number">{order.number}</strong>
        <div>
          <strong>{order.name}</strong>
          <div className="muted">{summary(order)}</div>
        </div>
        <div className="order-row-meta">
          <span className="muted nowrap">{formatWhen(order.pickupAt)}</span>
          <strong>{formatCentavos(order.totalCentavos)}</strong>
          <span className="person-tags">
            <StatusTag order={order} />
            <span className={order.paidAt ? 'tag tag-on' : 'tag'}>{order.paidAt ? 'Paid' : 'Unpaid'}</span>
          </span>
        </div>
        <button type="button" className="btn btn-quiet" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} order ${order.number}`}>
          {open ? 'Hide' : 'Details'}
        </button>
      </div>
      {open && <OrderDetail publicId={order.publicId} onPhone={onPhone} />}
    </li>
  );
}

function CustomerPanel({ phone, onClose }: { phone: string; onClose: () => void }) {
  const call = useStaffCall();
  const [typed, setTyped] = useState(phone);
  const [searched, setSearched] = useState(phone);
  const lookup = useQuery({ queryKey: ['admin', 'customer', searched], queryFn: ({ signal }) => call((token) => fetchCustomer(token, searched, signal)), enabled: searched !== '', retry: false });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSearched(typed.trim());
  };

  return (
    <section className="panel" aria-label="Orders from one phone number">
      <h2>Orders from one phone number</h2>
      <form className="filters" onSubmit={submit}>
        <label className="field">
          <span>Phone</span>
          <input value={typed} onChange={(event) => setTyped(event.target.value)} inputMode="tel" placeholder="0917 123 4567" />
        </label>
        <button type="submit" className="btn btn-primary">
          Look up
        </button>
        <button type="button" className="btn btn-quiet" onClick={onClose}>
          Close
        </button>
      </form>
      <p className="muted">A number is kept for 30 days after its order ends, so this only reaches that far back.</p>
      {lookup.isFetching && <p className="muted">Looking…</p>}
      {lookup.isError && (
        <p className="form-error" role="alert">
          {adminErrorMessage(lookup.error)}
        </p>
      )}
      {lookup.data && !lookup.isFetching && (
        <>
          <p>
            <strong>{lookup.data.count}</strong> {lookup.data.count === 1 ? 'order' : 'orders'} from {lookup.data.phone}, <strong>{formatCentavos(lookup.data.totalCentavos)}</strong> paid and collected.
          </p>
          <ul className="order-list-plain">
            {lookup.data.orders.map((order) => (
              <li key={order.publicId}>
                <strong>{order.number}</strong> <span className="muted">{order.businessDate}</span> {order.name}: {summary(order)} <StatusTag order={order} /> {formatCentavos(order.totalCentavos)}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export function OrdersPage() {
  const call = useStaffCall();
  const [draft, setDraft] = useState<Filters>(defaultFilters);
  const [applied, setApplied] = useState<Filters>(defaultFilters);
  const [lookupPhone, setLookupPhone] = useState<string | null>(null);

  const orders = useInfiniteQuery({
    queryKey: ['admin', 'orders', applied],
    queryFn: ({ pageParam, signal }) => call((token) => fetchAdminOrders(token, { ...toQuery(applied), cursor: pageParam }, signal)),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

  const set = (key: keyof Filters, value: string) => setDraft((current) => ({ ...current, [key]: value }));
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setApplied(draft);
  };
  const reset = () => {
    setDraft(defaultFilters());
    setApplied(defaultFilters());
  };

  const rows = orders.data?.pages.flatMap((page) => page.orders) ?? [];

  return (
    <>
      <div className="page-head">
        <h1>Orders</h1>
        <p className="muted">Every order by pickup day. Search by number, name or phone. Open one to see its history, cancel it or clear a payment.</p>
      </div>

      {lookupPhone !== null && <CustomerPanel phone={lookupPhone} onClose={() => setLookupPhone(null)} />}

      <form className="filters" onSubmit={submit} aria-label="Filter the orders">
        <label className="field">
          <span>From</span>
          <input type="date" value={draft.from} max={draft.to || undefined} onChange={(event) => set('from', event.target.value)} />
        </label>
        <label className="field">
          <span>To</span>
          <input type="date" value={draft.to} min={draft.from || undefined} onChange={(event) => set('to', event.target.value)} />
        </label>
        <label className="field">
          <span>Status</span>
          <select value={draft.status} onChange={(event) => set('status', event.target.value)}>
            <option value="">Any</option>
            {ORDER_STATUSES.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Payment</span>
          <select value={draft.paid} onChange={(event) => set('paid', event.target.value)}>
            <option value="">Any</option>
            <option value="true">Paid</option>
            <option value="false">Not paid</option>
          </select>
        </label>
        <label className="field">
          <span>Type</span>
          <select value={draft.type} onChange={(event) => set('type', event.target.value)}>
            <option value="">Any</option>
            <option value="dine-in">Dine in</option>
            <option value="take-out">Take out</option>
          </select>
        </label>
        <label className="field">
          <span>Search</span>
          <input value={draft.q} onChange={(event) => set('q', event.target.value)} placeholder="A5-K7P, Maria, 0917…" />
        </label>
        <div className="actions filter-actions">
          <button type="submit" className="btn btn-primary">
            Show orders
          </button>
          <button type="button" className="btn btn-quiet" onClick={reset}>
            Today
          </button>
          {lookupPhone === null && (
            <button type="button" className="btn btn-quiet" onClick={() => setLookupPhone('')}>
              Look up a phone
            </button>
          )}
        </div>
      </form>

      {orders.isPending && <p className="muted">Loading orders…</p>}
      {orders.isError && (
        <p className="form-error" role="alert">
          {adminErrorMessage(orders.error)}
        </p>
      )}
      {orders.data && rows.length === 0 && <p className="muted">No orders match.</p>}

      {rows.length > 0 && (
        <ul className="orders-list" aria-label="Orders">
          {rows.map((order) => (
            <OrderRow key={order.publicId} order={order} onPhone={setLookupPhone} />
          ))}
        </ul>
      )}

      {orders.hasNextPage && (
        <button type="button" className="btn btn-quiet" onClick={() => void orders.fetchNextPage()} disabled={orders.isFetchingNextPage}>
          {orders.isFetchingNextPage ? 'Loading…' : 'Show more orders'}
        </button>
      )}
    </>
  );
}
