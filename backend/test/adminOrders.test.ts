import { adminCustomerResponseSchema, adminOrderSchema, adminOrdersResponseSchema } from '@kape/contract';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { normalizePhone } from '../src/admin/ordersAdmin.js';
import { auditLog, orders } from '../src/db/schema.js';
import { instantAt } from '../src/domain/zonedTime.js';
import { seedDatabase } from '../src/seed/seedDatabase.js';
import { createStaff } from '../src/staff/createStaff.js';
import { connectTestDatabase, emptyAllTables } from './testDatabase.js';

const { db, pool } = connectTestDatabase();

const clock = instantAt('2026-11-28', 9 * 60, 'Asia/Manila');
const slot = (minutes: number) => instantAt('2026-11-28', 9 * 60 + minutes, 'Asia/Manila').toISOString();
const app = createApp({ db, frontendOrigins: [], logLevel: 'silent', now: () => clock, ordersPerMinute: 1000, loginAttempts: 1000 });

const PASSWORD = 'correct horse battery';
let bossToken = '';
let baristaToken = '';
let bossId = 0;
const login = async (email: string) => (await request(app).post('/api/v1/staff/login').send({ email, password: PASSWORD })).body.token as string;
const as = (token: string, req: request.Test) => req.set('Authorization', `Bearer ${token}`);
const admin = {
  get: (path: string, token = bossToken) => as(token, request(app).get(`/api/v1/admin${path}`)),
  del: (path: string, token = bossToken) => as(token, request(app).delete(`/api/v1/admin${path}`)),
};
const staffPost = (path: string, body: object) => as(baristaToken, request(app).post(`/api/v1/staff${path}`).send(body));

let keyCounter = 0;
async function place(name: string, phone: string | null = null, minutes = 15, itemId = 'latte', total = 17000): Promise<string> {
  const res = await request(app)
    .post('/api/v1/orders')
    .set('Idempotency-Key', `admin-orders-key-${String(++keyCounter).padStart(6, '0')}`)
    .send({ orderType: 'take-out', name, phone, pickupAt: slot(minutes), lines: [{ itemId, quantity: 1 }], expectedTotalCentavos: total });
  expect(res.status).toBe(201);
  return res.body.publicId as string;
}
const advance = async (publicId: string, steps: [string, string][]) => {
  for (const [from, to] of steps) expect((await staffPost(`/orders/${publicId}/status`, { from, to })).status).toBe(200);
};
const collect = (publicId: string) => advance(publicId, [['received', 'preparing'], ['preparing', 'ready'], ['ready', 'collected']]);
const pay = (publicId: string) => staffPost(`/orders/${publicId}/payment`, { method: 'cash' });
const move = (publicId: string, date: string) => db.update(orders).set({ businessDate: date }).where(eq(orders.publicId, publicId));
const names = (body: unknown) => adminOrdersResponseSchema.parse(body).orders.map((order) => order.name);

beforeEach(async () => {
  await emptyAllTables(pool);
  await seedDatabase(db);
  bossId = (await createStaff(db, { name: 'Boss', email: 'boss@example.com', password: PASSWORD, role: 'manager' })).id;
  await createStaff(db, { name: 'Ana', email: 'ana@example.com', password: PASSWORD, role: 'barista' });
  bossToken = await login('boss@example.com');
  baristaToken = await login('ana@example.com');
});
afterAll(() => pool.end());

describe('normalizePhone', () => {
  it('reads a mobile number however it was typed', () => {
    for (const text of ['09171234567', '0917 123 4567', '0917-123-4567', '+639171234567', '+63 917 123 4567', '639171234567', '(0917) 123.4567']) expect(normalizePhone(text), text).toBe('09171234567');
  });

  it('refuses what is not one', () => {
    for (const text of ['', 'maria', '9171234567', '0917123456', '091712345678', '+6391712345']) expect(normalizePhone(text), text).toBeNull();
  });
});

describe('access', () => {
  it('turns a barista away', async () => {
    const id = await place('Maria');
    for (const res of await Promise.all([admin.get('/orders', baristaToken), admin.get(`/orders/${id}`, baristaToken), admin.del(`/orders/${id}/payment`, baristaToken), admin.get('/customers?phone=09171234567', baristaToken)])) {
      expect(res.status).toBe(403);
    }
  });
});

describe('GET /api/v1/admin/orders', () => {
  it('lists today by default, newest first, with what the board shows', async () => {
    await place('First', '09171234567', 15);
    await place('Second', null, 30);
    const other = await place('Yesterday');
    await move(other, '2026-11-27');

    const res = await admin.get('/orders');
    expect(res.status).toBe(200);
    const body = adminOrdersResponseSchema.parse(res.body);
    expect(body.orders.map((order) => order.name)).toEqual(['Second', 'First']);
    expect(body.orders[1]).toMatchObject({ phone: '09171234567', businessDate: '2026-11-28', status: 'received', paidAt: null });
    expect(body.nextCursor).toBeNull();
  });

  it('takes a range of days, both ends included', async () => {
    for (const [name, date] of [['A', '2026-11-25'], ['B', '2026-11-26'], ['C', '2026-11-27'], ['D', '2026-11-28']] as const) await move(await place(name), date);
    expect(names((await admin.get('/orders?from=2026-11-26&to=2026-11-27')).body).sort()).toEqual(['B', 'C']);
    expect(names((await admin.get('/orders?from=2026-11-26')).body)).toEqual(['B']);
    expect(names((await admin.get('/orders?to=2026-11-25')).body)).toEqual(['A']);
  });

  it('filters by status, payment and type', async () => {
    const waiting = await place('Waiting');
    const paid = await place('Paid', null, 30);
    const unpaid = await place('Unpaid', null, 45);
    await collect(paid);
    await pay(paid);
    await collect(unpaid);
    expect(waiting).toBeTruthy();

    expect(names((await admin.get('/orders?status=collected')).body).sort()).toEqual(['Paid', 'Unpaid']);
    expect(names((await admin.get('/orders?paid=true')).body)).toEqual(['Paid']);
    expect(names((await admin.get('/orders?paid=false')).body).sort()).toEqual(['Unpaid', 'Waiting']);
    expect(names((await admin.get('/orders?status=collected&paid=false')).body)).toEqual(['Unpaid']);
    expect(names((await admin.get('/orders?type=dine-in')).body)).toEqual([]);
    expect(names((await admin.get('/orders?type=take-out')).body)).toHaveLength(3);
  });

  it('searches by order number, by part of a name, and by phone in any form', async () => {
    const maria = await place('Maria Santos', '09171234567', 15);
    await place('Mario', null, 30);
    await place('Jun', '09998887777', 45);

    const number = adminOrderSchema.parse((await admin.get(`/orders/${maria}`)).body).number;
    expect(names((await admin.get(`/orders?q=${encodeURIComponent(number.toLowerCase())}`)).body)).toEqual(['Maria Santos']);
    expect(names((await admin.get('/orders?q=mari')).body).sort()).toEqual(['Mario', 'Maria Santos'].sort());
    expect(names((await admin.get('/orders?q=SANTOS')).body)).toEqual(['Maria Santos']);
    for (const phone of ['09171234567', '+639171234567', '0917 123 4567']) expect(names((await admin.get(`/orders?q=${encodeURIComponent(phone)}`)).body), phone).toEqual(['Maria Santos']);
    expect(names((await admin.get('/orders?q=nobody')).body)).toEqual([]);
  });

  it('treats % and _ in a search as plain characters', async () => {
    await place('Fifty%off');
    await place('Maria', null, 30);
    expect(names((await admin.get(`/orders?q=${encodeURIComponent('%')}`)).body)).toEqual(['Fifty%off']);
    expect(names((await admin.get(`/orders?q=${encodeURIComponent('_')}`)).body)).toEqual([]);
  });

  it('pages 50 at a time with a cursor, without repeating or skipping', async () => {
    for (let i = 0; i < 53; i += 1) await place(`Customer ${i}`, null, 15 + (i % 8) * 15);
    const first = adminOrdersResponseSchema.parse((await admin.get('/orders')).body);
    expect(first.orders).toHaveLength(50);
    expect(first.nextCursor).toBeTruthy();
    const second = adminOrdersResponseSchema.parse((await admin.get(`/orders?cursor=${first.nextCursor}`)).body);
    expect(second.orders).toHaveLength(3);
    expect(second.nextCursor).toBeNull();
    const ids = [...first.orders, ...second.orders].map((order) => order.publicId);
    expect(new Set(ids).size).toBe(53);
  }, 60_000);

  it('refuses a bad filter, a backwards range and a bad cursor', async () => {
    expect((await admin.get('/orders?status=unicorn')).status).toBe(400);
    expect((await admin.get('/orders?paid=maybe')).status).toBe(400);
    expect((await admin.get('/orders?from=yesterday')).status).toBe(400);
    expect((await admin.get('/orders?from=2026-11-28&to=2026-11-01')).body.error.fields.from).toBeTruthy();
    expect((await admin.get('/orders?cursor=%21%21')).status).toBe(400);
  });
});

describe('GET /api/v1/admin/orders/:publicId', () => {
  it('gives the whole history, each step with who made it', async () => {
    const id = await place('Maria', '09171234567');
    await advance(id, [['received', 'preparing']]);
    const order = adminOrderSchema.parse((await admin.get(`/orders/${id}`)).body);

    expect(order.events.map((event) => [event.status, event.actor, event.staffName])).toEqual([
      ['received', 'customer', null],
      ['preparing', 'staff', 'Ana'],
    ]);
    expect(order.lines[0]).toMatchObject({ itemName: 'Latte', quantity: 1 });
  });

  it('says 404 for an unknown or malformed id', async () => {
    expect((await admin.get('/orders/not-an-order')).status).toBe(404);
    expect((await admin.get(`/orders/${'a'.repeat(22)}`)).status).toBe(404);
  });
});

describe('GET /api/v1/admin/customers', () => {
  it('lists everything from one phone number, in any form, and adds up what was paid', async () => {
    const one = await place('Maria', '09171234567', 15);
    const two = await place('Maria S', '09171234567', 30);
    await place('Jun', '09998887777', 45);
    await collect(one);
    await pay(one);
    await collect(two);

    const res = await admin.get(`/customers?phone=${encodeURIComponent('+63 917 123 4567')}`);
    expect(res.status).toBe(200);
    const body = adminCustomerResponseSchema.parse(res.body);
    expect(body).toMatchObject({ phone: '09171234567', count: 2, totalCentavos: 17000 });
    expect(body.orders.map((order) => order.name)).toEqual(['Maria S', 'Maria']);
  });

  it('finds orders from other days too', async () => {
    const old = await place('Maria', '09171234567');
    await move(old, '2026-11-10');
    expect(adminCustomerResponseSchema.parse((await admin.get('/customers?phone=09171234567')).body).count).toBe(1);
  });

  it('is empty for a number with no orders, and refuses something that is not a number', async () => {
    expect(adminCustomerResponseSchema.parse((await admin.get('/customers?phone=09170000000')).body)).toMatchObject({ count: 0, totalCentavos: 0, orders: [] });
    const bad = await admin.get('/customers?phone=maria');
    expect(bad.status).toBe(400);
    expect(bad.body.error.fields.phone).toBeTruthy();
    expect((await admin.get('/customers')).status).toBe(400);
  });

  it('cannot find an order whose phone was cleared', async () => {
    const id = await place('Maria', '09171234567');
    await db.update(orders).set({ phone: null }).where(eq(orders.publicId, id));
    expect(adminCustomerResponseSchema.parse((await admin.get('/customers?phone=09171234567')).body).count).toBe(0);
  });
});

describe('DELETE /api/v1/admin/orders/:publicId/payment', () => {
  it('clears a payment, in any status, and logs what it was', async () => {
    const id = await place('Maria');
    await pay(id);
    const res = await admin.del(`/orders/${id}/payment`);
    expect(res.status).toBe(200);
    expect(adminOrderSchema.parse(res.body)).toMatchObject({ paymentMethod: null, paidAt: null });

    const [entry] = await db.select().from(auditLog);
    expect(entry).toMatchObject({ staffId: bossId, entity: 'order', action: 'unpay', before: { paymentMethod: 'cash' }, after: { paymentMethod: null } });
    expect(entry?.entityId).toMatch(/^A5-.* 2026-11-28$/);
  });

  it('works on a collected order, which then counts as unpaid', async () => {
    const id = await place('Maria');
    await collect(id);
    await pay(id);
    await admin.del(`/orders/${id}/payment`);
    const today = (await admin.get('/today')).body;
    expect(today).toMatchObject({ revenueCentavos: 0, unpaidCollected: 1 });
  });

  it('can be paid again afterwards', async () => {
    const id = await place('Maria');
    await pay(id);
    await admin.del(`/orders/${id}/payment`);
    expect((await pay(id)).status).toBe(200);
  });

  it('does nothing, and logs nothing, for an order that was not paid', async () => {
    const id = await place('Maria');
    expect((await admin.del(`/orders/${id}/payment`)).status).toBe(200);
    expect(await db.select().from(auditLog)).toHaveLength(0);
  });

  it('says 404 for an unknown order', async () => {
    expect((await admin.del(`/orders/${'a'.repeat(22)}/payment`)).status).toBe(404);
  });
});

describe('cancelling because the shop is closed', () => {
  it('is a reason staff can give, and the customer sees it', async () => {
    const id = await place('Maria');
    const res = await staffPost(`/orders/${id}/status`, { from: 'received', to: 'cancelled', reason: 'shop_closed' });
    expect(res.status).toBe(200);
    expect(res.body.cancelReason).toBe('shop_closed');
    expect((await request(app).get(`/api/v1/orders/${id}`)).body.cancelReason).toBe('shop_closed');
  });

  it('shows in the history', async () => {
    const id = await place('Maria');
    await staffPost(`/orders/${id}/status`, { from: 'received', to: 'cancelled', reason: 'shop_closed' });
    expect(names((await admin.get('/orders?status=cancelled')).body)).toEqual(['Maria']);
  });
});
