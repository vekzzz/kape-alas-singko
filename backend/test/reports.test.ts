import { salesReportSchema, type CreateOrderRequest } from '@kape/contract';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { csvCell, csvLine } from '../src/admin/reports.js';
import { menuItems, orderItems, orders } from '../src/db/schema.js';
import { instantAt } from '../src/domain/zonedTime.js';
import { seedDatabase } from '../src/seed/seedDatabase.js';
import { createStaff } from '../src/staff/createStaff.js';
import { connectTestDatabase, emptyAllTables } from './testDatabase.js';

const { db, pool } = connectTestDatabase();

const clock = instantAt('2026-11-28', 6 * 60, 'Asia/Manila');
const app = createApp({ db, frontendOrigins: [], logLevel: 'silent', now: () => clock, ordersPerMinute: 1000, loginAttempts: 1000 });

const PASSWORD = 'correct horse battery';
let bossToken = '';
let baristaToken = '';
const login = async (email: string) => (await request(app).post('/api/v1/staff/login').send({ email, password: PASSWORD })).body.token as string;
const as = (token: string, req: request.Test) => req.set('Authorization', `Bearer ${token}`);
const get = (path: string, token = bossToken) => as(token, request(app).get(`/api/v1/admin${path}`));
const staffPost = (path: string, body: object) => as(baristaToken, request(app).post(`/api/v1/staff${path}`).send(body));

const LATTE = 17000;
const PANDESAL = 9000;
let keyCounter = 0;
async function place(name: string, lines: CreateOrderRequest['lines'], total: number, pickupMinutes: number): Promise<string> {
  const res = await request(app)
    .post('/api/v1/orders')
    .set('Idempotency-Key', `report-key-${String(++keyCounter).padStart(6, '0')}`)
    .send({ orderType: 'take-out', name, phone: null, pickupAt: instantAt('2026-11-28', pickupMinutes, 'Asia/Manila').toISOString(), lines, expectedTotalCentavos: total });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.publicId as string;
}
async function collect(id: string, method: 'cash' | 'gcash' | null) {
  for (const [from, to] of [['received', 'preparing'], ['preparing', 'ready'], ['ready', 'collected']]) await staffPost(`/orders/${id}/status`, { from, to });
  if (method) await staffPost(`/orders/${id}/payment`, { method });
}
const move = (id: string, date: string) => db.update(orders).set({ businessDate: date }).where(eq(orders.publicId, id));
const report = async (from = '2026-11-28', to = '2026-11-28') => salesReportSchema.parse((await get(`/reports/sales?from=${from}&to=${to}`)).body);

beforeEach(async () => {
  await emptyAllTables(pool);
  await seedDatabase(db);
  await createStaff(db, { name: 'Boss', email: 'boss@example.com', password: PASSWORD, role: 'manager' });
  await createStaff(db, { name: 'Ana', email: 'ana@example.com', password: PASSWORD, role: 'barista' });
  bossToken = await login('boss@example.com');
  baristaToken = await login('ana@example.com');
});
afterAll(() => pool.end());

describe('csvCell', () => {
  it('leaves plain text alone and wraps what needs it', () => {
    expect(csvCell('Maria')).toBe('Maria');
    expect(csvCell('Santos, Maria')).toBe('"Santos, Maria"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(12.5)).toBe('12.5');
  });

  it('defuses a cell a spreadsheet would run as a formula', () => {
    for (const text of ['=HYPERLINK("http://evil")', '+1+1', '-2+3', '@SUM(A1)']) expect(csvCell(text).replace(/^"/, '')).toMatch(/^'/);
    expect(csvCell(-5)).toBe('-5');
  });

  it('joins a line', () => {
    expect(csvLine(['a', 'b,c', 3, null])).toBe('a,"b,c",3,');
  });
});

describe('access and range', () => {
  it('turns a barista away', async () => {
    expect((await get('/reports/sales?from=2026-11-28&to=2026-11-28', baristaToken)).status).toBe(403);
    expect((await get('/reports/sales.csv?from=2026-11-28&to=2026-11-28&kind=orders', baristaToken)).status).toBe(403);
  });

  it('refuses a missing, bad, backwards or too long range', async () => {
    expect((await get('/reports/sales')).status).toBe(400);
    expect((await get('/reports/sales?from=yesterday&to=today')).status).toBe(400);
    expect((await get('/reports/sales?from=2026-11-28&to=2026-11-01')).body.error.fields.from).toBeTruthy();
    expect((await get('/reports/sales?from=2026-10-01&to=2026-11-28')).body.error.fields.to).toMatch(/31/);
    expect((await get('/reports/sales?from=2026-10-29&to=2026-11-28')).status).toBe(200);
    expect((await get('/reports/sales?from=2026-10-28&to=2026-11-28')).status).toBe(400);
  });
});

describe('GET /api/v1/admin/reports/sales', () => {
  it('is empty on a day with no orders, with a row for every day', async () => {
    const empty = await report('2026-11-26', '2026-11-28');
    expect(empty).toMatchObject({ orders: 0, revenueCentavos: 0, unpaidCollected: [], cancelled: [], byPayment: [], byItem: [], byHour: [] });
    expect(empty.byDay).toEqual([
      { date: '2026-11-26', orders: 0, revenueCentavos: 0 },
      { date: '2026-11-27', orders: 0, revenueCentavos: 0 },
      { date: '2026-11-28', orders: 0, revenueCentavos: 0 },
    ]);
  });

  it('counts takings from collected, paid orders only', async () => {
    const paid = await place('Paid', [{ itemId: 'latte', quantity: 2 }], LATTE * 2, 9 * 60);
    const unpaid = await place('Unpaid', [{ itemId: 'latte', quantity: 1 }], LATTE, 9 * 60 + 15);
    await place('Waiting', [{ itemId: 'latte', quantity: 1 }], LATTE, 9 * 60 + 30);
    const cancelled = await place('Gone', [{ itemId: 'latte', quantity: 1 }], LATTE, 9 * 60 + 45);
    await collect(paid, 'cash');
    await collect(unpaid, null);
    await staffPost(`/orders/${cancelled}/status`, { from: 'received', to: 'cancelled', reason: 'no_show' });

    const result = await report();
    expect(result.orders).toBe(3);
    expect(result.revenueCentavos).toBe(LATTE * 2);
    expect(result.unpaidCollected).toEqual([expect.objectContaining({ number: expect.any(String), name: 'Unpaid', totalCentavos: LATTE, businessDate: '2026-11-28' })]);
    expect(result.cancelled).toEqual([{ reason: 'no_show', count: 1 }]);
  });

  it('splits takings by how they were paid', async () => {
    const one = await place('One', [{ itemId: 'latte', quantity: 1 }], LATTE, 9 * 60);
    const two = await place('Two', [{ itemId: 'latte', quantity: 2 }], LATTE * 2, 9 * 60 + 15);
    const three = await place('Three', [{ itemId: 'latte', quantity: 1 }], LATTE, 9 * 60 + 30);
    await collect(one, 'cash');
    await collect(two, 'gcash');
    await collect(three, 'cash');
    expect((await report()).byPayment).toEqual([
      { method: 'cash', orders: 2, revenueCentavos: LATTE * 2 },
      { method: 'gcash', orders: 1, revenueCentavos: LATTE * 2 },
    ]);
  });

  it('ranks items by what they brought in, with quantity', async () => {
    const id = await place('Mixed', [{ itemId: 'latte', quantity: 3 }, { itemId: 'pandesal', quantity: 2 }], LATTE * 3 + PANDESAL * 2, 9 * 60);
    const other = await place('Other', [{ itemId: 'pandesal', quantity: 5 }], PANDESAL * 5, 9 * 60 + 15);
    await collect(id, 'cash');
    await collect(other, 'cash');
    const items = (await report()).byItem;
    expect(items).toEqual([
      { itemId: 'pandesal', name: 'Pan de sal', quantity: 7, revenueCentavos: PANDESAL * 7 },
      { itemId: 'latte', name: 'Latte', quantity: 3, revenueCentavos: LATTE * 3 },
    ]);
  });

  it('keeps an item that was taken off the menu, under the name it sold as', async () => {
    const id = await place('Old', [{ itemId: 'pandesal', quantity: 2 }], PANDESAL * 2, 9 * 60);
    await collect(id, 'cash');
    await db.update(orderItems).set({ menuItemId: null }).where(eq(orderItems.itemName, 'Pan de sal'));
    expect((await report()).byItem).toEqual([{ itemId: null, name: 'Pan de sal', quantity: 2, revenueCentavos: PANDESAL * 2 }]);
  });

  it('uses the current name of an item that was renamed', async () => {
    const id = await place('Renamed', [{ itemId: 'pandesal', quantity: 1 }], PANDESAL, 9 * 60);
    await collect(id, 'cash');
    await db.update(menuItems).set({ name: 'Classic pandesal' }).where(eq(menuItems.id, 'pandesal'));
    expect((await report()).byItem[0]?.name).toBe('Classic pandesal');
  });

  it('groups by the shop-local hour of pickup', async () => {
    const early = await place('Early', [{ itemId: 'latte', quantity: 1 }], LATTE, 7 * 60 + 30);
    const early2 = await place('Early 2', [{ itemId: 'latte', quantity: 1 }], LATTE, 7 * 60 + 45);
    const late = await place('Late', [{ itemId: 'latte', quantity: 1 }], LATTE, 17 * 60);
    for (const id of [early, early2, late]) await collect(id, 'cash');
    expect((await report()).byHour).toEqual([
      { hour: 7, orders: 2, revenueCentavos: LATTE * 2 },
      { hour: 17, orders: 1, revenueCentavos: LATTE },
    ]);
  });

  it('adds up the same everywhere: takings, days, hours, payments and items', async () => {
    const ids = [
      await place('A', [{ itemId: 'latte', quantity: 2 }], LATTE * 2, 8 * 60),
      await place('B', [{ itemId: 'pandesal', quantity: 3 }], PANDESAL * 3, 9 * 60),
      await place('C', [{ itemId: 'latte', quantity: 1 }], LATTE, 10 * 60),
    ];
    await collect(ids[0]!, 'cash');
    await collect(ids[1]!, 'gcash');
    await collect(ids[2]!, 'cash');
    await move(ids[2]!, '2026-11-27');

    const result = await report('2026-11-27', '2026-11-28');
    const sum = (rows: { revenueCentavos: number }[]) => rows.reduce((total, row) => total + row.revenueCentavos, 0);
    expect(result.revenueCentavos).toBe(LATTE * 3 + PANDESAL * 3);
    for (const rows of [result.byDay, result.byHour, result.byPayment, result.byItem]) expect(sum(rows)).toBe(result.revenueCentavos);
    expect(result.byDay.map((day) => [day.date, day.revenueCentavos])).toEqual([['2026-11-27', LATTE], ['2026-11-28', LATTE * 2 + PANDESAL * 3]]);
  });

  it('keeps to the days asked for', async () => {
    const inside = await place('Inside', [{ itemId: 'latte', quantity: 1 }], LATTE, 9 * 60);
    const outside = await place('Outside', [{ itemId: 'latte', quantity: 1 }], LATTE, 9 * 60 + 15);
    await collect(inside, 'cash');
    await collect(outside, 'cash');
    await move(outside, '2026-11-20');
    expect((await report('2026-11-28', '2026-11-28')).revenueCentavos).toBe(LATTE);
    expect((await report('2026-11-20', '2026-11-28')).revenueCentavos).toBe(LATTE * 2);
  });

  it('stops counting an order whose payment was cleared', async () => {
    const id = await place('Oops', [{ itemId: 'latte', quantity: 1 }], LATTE, 9 * 60);
    await collect(id, 'cash');
    await as(bossToken, request(app).delete(`/api/v1/admin/orders/${id}/payment`));
    const result = await report();
    expect(result.revenueCentavos).toBe(0);
    expect(result.unpaidCollected).toHaveLength(1);
  });
});

describe('GET /api/v1/admin/reports/sales.csv', () => {
  const csv = async (kind: string, from = '2026-11-28', to = '2026-11-28') => get(`/reports/sales.csv?from=${from}&to=${to}&kind=${kind}`).buffer(true).parse((res, done) => {
    let data = '';
    res.setEncoding('utf8');
    res.on('data', (chunk: string) => (data += chunk));
    res.on('end', () => done(null, data));
  });

  it('downloads one row per order, with a filename and no phone numbers', async () => {
    const id = await place('Maria, "Mia" Santos', [{ itemId: 'latte', quantity: 2 }], LATTE * 2, 9 * 60);
    await collect(id, 'cash');
    await place('=EVIL()', [{ itemId: 'latte', quantity: 1 }], LATTE, 9 * 60 + 15);

    const res = await csv('orders');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/csv/);
    expect(res.headers['content-disposition']).toBe('attachment; filename="sales-orders-2026-11-28_2026-11-28.csv"');
    const lines = (res.body as string).replace(/^\uFEFF/, '').trimEnd().split('\r\n');
    expect(lines[0]).toBe('Date,Number,Type,Name,Pickup,Status,Cancel reason,Total (PHP),Payment,Paid at');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toMatch(/^2026-11-28,A5-[A-Z0-9]+,take-out,"Maria, ""Mia"" Santos",2026-11-28 09:00,collected,,340\.00,cash,\d{4}-\d\d-\d\d \d\d:\d\d$/);
    expect(lines[2]).toContain("'=EVIL()");
    expect(res.body as string).not.toMatch(/09\d{9}/);
  });

  it('downloads one row per item', async () => {
    const id = await place('Maria', [{ itemId: 'latte', quantity: 3 }], LATTE * 3, 9 * 60);
    await collect(id, 'cash');
    const res = await csv('items');
    const lines = (res.body as string).replace(/^\uFEFF/, '').trimEnd().split('\r\n');
    expect(lines).toEqual(['Item,Quantity,Revenue (PHP)', 'Latte,3,510.00']);
    expect(res.headers['content-disposition']).toContain('sales-items-2026-11-28_2026-11-28.csv');
  });

  it('is just the header for a day with nothing', async () => {
    const res = await csv('orders');
    expect((res.body as string).replace(/^\uFEFF/, '').trimEnd().split('\r\n')).toHaveLength(1);
  });

  it('refuses a bad kind or range', async () => {
    expect((await get('/reports/sales.csv?from=2026-11-28&to=2026-11-28&kind=phones')).status).toBe(400);
    expect((await get('/reports/sales.csv?from=2026-11-28&to=2026-11-28')).status).toBe(400);
    expect((await get('/reports/sales.csv?from=2026-01-01&to=2026-11-28&kind=orders')).status).toBe(400);
  });
});
