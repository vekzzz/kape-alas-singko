export const STOCK_MAX = 999;

/** A count one step up or down, kept between 0 and the most a count can be. */
export function stepStock(current: number, delta: number): number {
  return Math.min(STOCK_MAX, Math.max(0, current + delta));
}

/** A count typed into the board: a whole number from 0 to 999, or null for anything else. */
export function parseStock(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,3}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value <= STOCK_MAX ? value : null;
}
