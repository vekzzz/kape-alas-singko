/** Money in centavos as pesos, with cents only when there are some: 17000 is ₱170, 17050 is ₱170.50. */
export function formatCentavos(centavos: number): string {
  const pesos = centavos / 100;
  const text = pesos.toLocaleString('en-PH', { minimumFractionDigits: Number.isInteger(pesos) ? 0 : 2, maximumFractionDigits: 2 });
  return `₱${text}`;
}

/** A moment in the shop's own time, for the audit log: "Nov 28, 9:05 AM". */
export function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** A short, readable value for the audit log's before and after columns. */
export function formatValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value === '' ? '(empty)' : value;
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return JSON.stringify(value);
}

/** "name: Ana → Ana R., role: barista → manager". Fields only one side has are shown alone. */
export function describeChange(before: Record<string, unknown> | null, after: Record<string, unknown> | null): string {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  if (keys.length === 0) return '';
  return keys
    .map((key) => {
      const was = before && key in before ? formatValue(before[key]) : null;
      const now = after && key in after ? formatValue(after[key]) : null;
      if (was !== null && now !== null) return `${key}: ${was} → ${now}`;
      return `${key}: ${now ?? was}`;
    })
    .join(', ');
}
