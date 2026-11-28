import { useQuery } from '@tanstack/react-query';
import { fetchToday } from '../api/admin';
import { useStaffCall } from '../staff/useStaffCall';
import { adminErrorMessage } from './adminErrors';
import { formatCentavos } from './format';

export const TODAY_KEY = ['admin', 'today'] as const;

function dayLabel(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-PH', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' });
}

export function TodayPage() {
  const call = useStaffCall();
  const today = useQuery({
    queryKey: TODAY_KEY,
    queryFn: ({ signal }) => call((token) => fetchToday(token, signal)),
    refetchInterval: 60_000,
  });

  if (today.isPending) return <p className="muted">Loading today…</p>;
  if (today.isError) {
    return (
      <p className="form-error" role="alert">
        {adminErrorMessage(today.error)}
      </p>
    );
  }

  const data = today.data;
  return (
    <>
      <div className="page-head">
        <h1>Today</h1>
        <p className="muted">{dayLabel(data.date)}</p>
      </div>

      {!data.acceptingOrders && (
        <p className="notice notice-warn" role="status">
          Online orders are paused. Customers can see the menu but cannot place orders. Resume them from the board.
        </p>
      )}

      <ul className="tiles" aria-label="Today's numbers">
        <li className="tile">
          <span className="tile-label">Orders</span>
          <strong className="tile-value">{data.orders}</strong>
          <span className="tile-note">not cancelled</span>
        </li>
        <li className="tile">
          <span className="tile-label">Still open</span>
          <strong className="tile-value">{data.open}</strong>
          <span className="tile-note">to make or hand over</span>
        </li>
        <li className="tile">
          <span className="tile-label">Taken</span>
          <strong className="tile-value">{formatCentavos(data.revenueCentavos)}</strong>
          <span className="tile-note">collected and paid</span>
        </li>
        <li className={data.unpaidCollected > 0 ? 'tile tile-warn' : 'tile'}>
          <span className="tile-label">Collected, not paid</span>
          <strong className="tile-value">{data.unpaidCollected}</strong>
          <span className="tile-note">{data.unpaidCollected > 0 ? 'check these at the counter' : 'all settled'}</span>
        </li>
      </ul>

      {data.lowStock.length > 0 && (
        <section className="panel" aria-label="Running low">
          <h2>Running low</h2>
          <ul className="chips">
            {data.lowStock.map((item) => (
              <li key={item.itemId} className="chip">
                {item.name}: {item.remaining} left
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="panel" aria-label="Sold out">
        <h2>Sold out now</h2>
        {data.soldOut.length === 0 ? (
          <p className="muted">Everything is available.</p>
        ) : (
          <ul className="chips">
            {data.soldOut.map((item) => (
              <li key={item.itemId} className="chip">
                {item.name}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
