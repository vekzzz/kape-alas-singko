import type { CsvKind, SalesReport } from '@kape/contract';
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { fetchSalesCsv, fetchSalesReport } from '../api/admin';
import { manilaDate } from '../lib/time';
import { useStaffCall } from '../staff/useStaffCall';
import { adminErrorMessage } from './adminErrors';
import { formatCentavos } from './format';
import { REASON_LABELS } from './OrdersPage';
import { PRESETS, barPercent, csvFilename, hourLabel, presetRange, rangeProblem, type PresetId, type Range } from './reportRange';

const today = () => manilaDate(Date.now());
const PAYMENT_LABELS = { cash: 'Cash', gcash: 'GCash' } as const;

function Bar({ value, max }: { value: number; max: number }) {
  return (
    <span className="bar" aria-hidden="true">
      <span style={{ width: `${barPercent(value, max)}%` }} />
    </span>
  );
}

function Report({ report }: { report: SalesReport }) {
  const paidOrders = report.byPayment.reduce((sum, row) => sum + row.orders, 0);
  const average = paidOrders > 0 ? Math.round(report.revenueCentavos / paidOrders) : 0;
  const maxDay = Math.max(0, ...report.byDay.map((day) => day.revenueCentavos));
  const maxHour = Math.max(0, ...report.byHour.map((hour) => hour.revenueCentavos));
  const maxItem = Math.max(0, ...report.byItem.map((item) => item.revenueCentavos));
  const cancelledCount = report.cancelled.reduce((sum, row) => sum + row.count, 0);

  return (
    <>
      <ul className="tiles" aria-label="Totals">
        <li className="tile">
          <span className="tile-label">Taken</span>
          <strong className="tile-value">{formatCentavos(report.revenueCentavos)}</strong>
          <span className="tile-note">collected and paid</span>
        </li>
        <li className="tile">
          <span className="tile-label">Orders</span>
          <strong className="tile-value">{report.orders}</strong>
          <span className="tile-note">not cancelled</span>
        </li>
        <li className="tile">
          <span className="tile-label">Average order</span>
          <strong className="tile-value">{formatCentavos(average)}</strong>
          <span className="tile-note">of paid orders</span>
        </li>
        <li className={cancelledCount > 0 ? 'tile tile-warn' : 'tile'}>
          <span className="tile-label">Cancelled</span>
          <strong className="tile-value">{cancelledCount}</strong>
          <span className="tile-note">{report.cancelled.map((row) => `${row.count} ${REASON_LABELS[row.reason].toLowerCase()}`).join(', ') || 'none'}</span>
        </li>
      </ul>

      {report.unpaidCollected.length > 0 && (
        <section className="panel" aria-label="Collected but not paid">
          <h2>Collected but not paid ({report.unpaidCollected.length})</h2>
          <p className="muted">These are not in the takings. Mark them paid on the board, or leave them if they were given away.</p>
          <ul className="order-list-plain">
            {report.unpaidCollected.map((order) => (
              <li key={order.publicId}>
                <strong>{order.number}</strong> <span className="muted">{order.businessDate}</span> {order.name} {formatCentavos(order.totalCentavos)}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="two-up">
        <section className="panel" aria-label="By day">
          <h2>By day</h2>
          <table className="table compact">
            <tbody>
              {report.byDay.map((day) => (
                <tr key={day.date}>
                  <th scope="row">{day.date}</th>
                  <td>
                    <Bar value={day.revenueCentavos} max={maxDay} />
                  </td>
                  <td className="num">{day.orders}</td>
                  <td className="num">{formatCentavos(day.revenueCentavos)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="panel" aria-label="By hour">
          <h2>By pickup hour</h2>
          {report.byHour.length === 0 ? (
            <p className="muted">No sales.</p>
          ) : (
            <table className="table compact">
              <tbody>
                {report.byHour.map((hour) => (
                  <tr key={hour.hour}>
                    <th scope="row">{hourLabel(hour.hour)}</th>
                    <td>
                      <Bar value={hour.revenueCentavos} max={maxHour} />
                    </td>
                    <td className="num">{hour.orders}</td>
                    <td className="num">{formatCentavos(hour.revenueCentavos)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      <div className="two-up">
        <section className="panel" aria-label="By item">
          <h2>Best sellers</h2>
          {report.byItem.length === 0 ? (
            <p className="muted">No sales.</p>
          ) : (
            <table className="table compact">
              <tbody>
                {report.byItem.map((item) => (
                  <tr key={item.itemId ?? item.name}>
                    <th scope="row">{item.name}</th>
                    <td>
                      <Bar value={item.revenueCentavos} max={maxItem} />
                    </td>
                    <td className="num">{item.quantity}×</td>
                    <td className="num">{formatCentavos(item.revenueCentavos)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="panel" aria-label="How they paid">
          <h2>How they paid</h2>
          {report.byPayment.length === 0 ? (
            <p className="muted">No sales.</p>
          ) : (
            <table className="table compact">
              <tbody>
                {report.byPayment.map((row) => (
                  <tr key={row.method}>
                    <th scope="row">{PAYMENT_LABELS[row.method]}</th>
                    <td className="num">{row.orders} orders</td>
                    <td className="num">{formatCentavos(row.revenueCentavos)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </>
  );
}

export function ReportsPage() {
  const call = useStaffCall();
  const [draft, setDraft] = useState<Range>(() => presetRange('week', today()));
  const [applied, setApplied] = useState<Range>(() => presetRange('week', today()));
  const [downloadProblem, setDownloadProblem] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<CsvKind | null>(null);

  const draftProblem = rangeProblem(draft);
  const report = useQuery({ queryKey: ['admin', 'report', applied], queryFn: ({ signal }) => call((token) => fetchSalesReport(token, applied, signal)) });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draftProblem) setApplied(draft);
  };
  const choose = (preset: PresetId) => {
    const range = presetRange(preset, today());
    setDraft(range);
    setApplied(range);
  };

  const download = async (kind: CsvKind) => {
    setDownloading(kind);
    setDownloadProblem(null);
    try {
      const text = await call((token) => fetchSalesCsv(token, { ...applied, kind }));
      const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = csvFilename(kind, applied);
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      setDownloadProblem(adminErrorMessage(error));
    } finally {
      setDownloading(null);
    }
  };

  return (
    <>
      <div className="page-head">
        <h1>Reports</h1>
        <p className="muted">Sales by pickup day. Takings count orders that were collected and paid, so every table below adds up to the same number.</p>
      </div>

      <form className="filters" onSubmit={submit} aria-label="Choose the days">
        <label className="field">
          <span>From</span>
          <input type="date" value={draft.from} onChange={(event) => setDraft((current) => ({ ...current, from: event.target.value }))} />
        </label>
        <label className="field">
          <span>To</span>
          <input type="date" value={draft.to} onChange={(event) => setDraft((current) => ({ ...current, to: event.target.value }))} />
        </label>
        <div className="actions filter-actions">
          <button type="submit" className="btn btn-primary" disabled={draftProblem !== null}>
            Show report
          </button>
          {PRESETS.map((preset) => (
            <button key={preset.id} type="button" className="btn btn-quiet" onClick={() => choose(preset.id)}>
              {preset.label}
            </button>
          ))}
        </div>
      </form>
      {draftProblem && <p className="form-error">{draftProblem}</p>}

      {report.isPending && <p className="muted">Working it out…</p>}
      {report.isError && (
        <p className="form-error" role="alert">
          {adminErrorMessage(report.error)}
        </p>
      )}

      {report.data && (
        <>
          <div className="actions">
            <button type="button" className="btn btn-quiet" onClick={() => void download('orders')} disabled={downloading !== null}>
              {downloading === 'orders' ? 'Preparing…' : 'Download orders (CSV)'}
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => void download('items')} disabled={downloading !== null}>
              {downloading === 'items' ? 'Preparing…' : 'Download items (CSV)'}
            </button>
          </div>
          {downloadProblem && (
            <p className="form-error" role="alert">
              {downloadProblem}
            </p>
          )}
          <Report report={report.data} />
        </>
      )}
    </>
  );
}
