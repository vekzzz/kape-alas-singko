import { adminMenuItemSchema, adminTodayResponseSchema, menuResponseSchema, notEnoughStockDetailsSchema, staffMenuResponseSchema, type CreateOrderRequest } from '@kape/contract';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { auditLog, menuItems, orders } from '../src/db/schema.js';
import { instantAt } from '../src/domain/zonedTime.js';
import { seedDatabase } from '../src/seed/seedDatabase.js';
import { createStaff } from '../src/staff/createStaff.js';
import { connectTestDatabase, emptyAllTables } from './testDatabase.js';

const { db, pool } = connectTestDatabase();

const clock = instantAt('2026-11-28', 9 * 60, 'Asia/Manila');
const slot = instantAt('2026-11-28', 9 * 60 + 15, 'Asia/Manila').toISOString();
const app = createApp({ db, frontendOrigins: [], logLevel: 'silent', now: () => clock, ordersPerMinute: 1000, loginAttempts: 1000 });

const PASSWORD = 'correct horse battery';
let bossToken = '';
let baristaToken = '';
let baristaId = 0;
const as = (token: string, req: request.Test) => req.set('Authorization', `Bearer ${token}`);
const login = async (email: string) => (await request(app).post('/api/v1/staff/login').send({ email, password: PASSWORD })).body.token as string;
const board = (body: object, id = 'ensaymada', token = baristaToken) => as(token, request(app).patch(`/api/v1/staff/menu-items/${id}`).send(body));
const admin = {
  get: (path: string) => as(bossToken, request(app).get(`/api/v1/admin${path}`)),
  post: (path: string, body: object = {}) => as(bossToken, request(app).post(`/api/v1/admin${path}`).send(body)),
  patch: (path: string, body: object) => as(bossToken, request(app).patch(`/api/v1/admin${path}`).send(body)),
};

let keyCounter = 0;
const place = (lines: CreateOrderRequest['lines'], expected: number, key = `stock-key-${String(++keyCounter).padStart(6, '0')}`) =>
  request(app).post('/api/v1/orders').set('Idempotency-Key', key).send({ orderType: 'take-out', name: 'Maria', phone: null, pickupAt: slot, lines, expectedTotalCentavos: expected });

const ENSAYMADA = 'ensaymada';
const PRICE = 14000; // seeded price of one ensaymada, in centavos
const PANDESAL = 9000;
const stockOf = async (id = ENSAYMADA) => (await db.select().from(menuItems).where(eq(menuItems.id, id)))[0]?.stockQuantity;
const setStock = (value: number | null, id = ENSAYMADA) => db.update(menuItems).set({ stockQuantity: value }).where(eq(menuItems.id, id));
const publicItem = async (id = ENSAYMADA) => menuResponseSchema.parse((await request(app).get('/api/v1/menu')).body).items.find((item) => item.id === id);

beforeEach(async () => {
  await emptyAllTables(pool);
  await seedDatabase(db);
  await createStaff(db, { name: 'Boss', email: 'boss@example.com', password: PASSWORD, role: 'manager' });
  baristaId = (await createStaff(db, { name: 'Ana', email: 'ana@example.com', password: PASSWORD, role: 'barista' })).id;
  bossToken = await login('boss@example.com');
  baristaToken = await login('ana@example.com');
});
afterAll(() => pool.end());

describe('what customers see', () => {
  it('says nothing about an item that is not counted', async () => {
    expect(await publicItem()).toMatchObject({ isSoldOut: false, remaining: null });
  });

  it('keeps the exact count private above 3', async () => {
    await setStock(4);
    expect(await publicItem()).toMatchObject({ isSoldOut: false, remaining: null });
    await setStock(40);
    expect(await publicItem()).toMatchObject({ remaining: null });
  });

  it('shows "only N left" at 3, 2 and 1', async () => {
    for (const left of [3, 2, 1]) {
      await setStock(left);
      expect(await publicItem()).toMatchObject({ isSoldOut: false, remaining: left });
    }
  });

  it('sells out at 0, as if marked, without touching the flag', async () => {
    await setStock(0);
    expect(await publicItem()).toMatchObject({ isSoldOut: true, remaining: null });
    expect((await db.select().from(menuItems).where(eq(menuItems.id, ENSAYMADA)))[0]?.isSoldOut).toBe(false);
  });

  it('comes back when staff add to the count', async () => {
    await setStock(0);
    await board({ stockQuantity: 5 });
    expect(await publicItem()).toMatchObject({ isSoldOut: false });
  });
});

describe('placing an order for a counted item', () => {
  it('takes the quantity off the count', async () => {
    await setStock(10);
    const res = await place([{ itemId: ENSAYMADA, quantity: 3 }], PRICE * 3);
    expect(res.status).toBe(201);
    expect(await stockOf()).toBe(7);
  });

  it('adds up the same item on two lines', async () => {
    await setStock(10);
    await place([{ itemId: ENSAYMADA, quantity: 2 }, { itemId: ENSAYMADA, quantity: 3, note: 'extra' }], PRICE * 5);
    expect(await stockOf()).toBe(5);
  });

  it('lets an order take the very last one, and then the item is sold out', async () => {
    await setStock(2);
    expect((await place([{ itemId: ENSAYMADA, quantity: 2 }], PRICE * 2)).status).toBe(201);
    expect(await stockOf()).toBe(0);
    const next = await place([{ itemId: ENSAYMADA, quantity: 1 }], PRICE);
    expect(next.status).toBe(409);
    expect(next.body.error.code).toBe('ITEM_UNAVAILABLE');
  });

  it('refuses more than is left, says how many are, and takes nothing', async () => {
    await setStock(2);
    const res = await place([{ itemId: ENSAYMADA, quantity: 3 }], PRICE * 3);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NOT_ENOUGH_STOCK');
    expect(res.body.error.message).toBe('Only 2 Ensaymada left.');
    expect(notEnoughStockDetailsSchema.parse(res.body.error.details)).toEqual({ items: [{ itemId: ENSAYMADA, name: 'Ensaymada', available: 2 }] });
    expect(await stockOf()).toBe(2);
    expect(await db.select().from(orders)).toHaveLength(0);
  });

  it('refuses the whole order when one item is short, and leaves the others\' counts alone', async () => {
    await setStock(1);
    await setStock(9, 'pandesal');
    const again = await place([{ itemId: 'pandesal', quantity: 4 }, { itemId: ENSAYMADA, quantity: 2 }], PANDESAL * 4 + PRICE * 2);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('NOT_ENOUGH_STOCK');
    expect(await stockOf('pandesal')).toBe(9);
    expect(await stockOf()).toBe(1);
  });

  it('leaves an item that is not counted alone', async () => {
    expect((await place([{ itemId: ENSAYMADA, quantity: 5 }], PRICE * 5)).status).toBe(201);
    expect(await stockOf()).toBeNull();
  });

  it('takes nothing when the order is refused for another reason', async () => {
    await setStock(10);
    const wrongTotal = await place([{ itemId: ENSAYMADA, quantity: 2 }], 1);
    expect(wrongTotal.status).toBe(409);
    expect(wrongTotal.body.error.code).toBe('PRICE_CHANGED');
    expect(await stockOf()).toBe(10);
  });

  it('takes it only once when the same order is sent twice', async () => {
    await setStock(10);
    const first = await place([{ itemId: ENSAYMADA, quantity: 3 }], PRICE * 3, 'stock-same-key-0001');
    const second = await place([{ itemId: ENSAYMADA, quantity: 3 }], PRICE * 3, 'stock-same-key-0001');
    expect([first.status, second.status]).toEqual([201, 200]);
    expect(await stockOf()).toBe(7);
  });

  it('never lets two customers take the last ones at the same moment', async () => {
    await setStock(3);
    const answers = await Promise.all(Array.from({ length: 6 }, () => place([{ itemId: ENSAYMADA, quantity: 1 }], PRICE)));
    const placed = answers.filter((answer) => answer.status === 201);
    expect(placed).toHaveLength(3);
    for (const answer of answers.filter((a) => a.status !== 201)) expect(['NOT_ENOUGH_STOCK', 'ITEM_UNAVAILABLE']).toContain(answer.body.error.code);
    expect(await stockOf()).toBe(0);
    expect(await db.select().from(orders)).toHaveLength(3);
  });
});

describe('cancelling puts the count back', () => {
  it('when the customer cancels', async () => {
    await setStock(10);
    const order = await place([{ itemId: ENSAYMADA, quantity: 4 }], PRICE * 4);
    expect(await stockOf()).toBe(6);
    expect((await request(app).post(`/api/v1/orders/${order.body.publicId}/cancel`)).status).toBe(200);
    expect(await stockOf()).toBe(10);
  });

  it('when staff cancel, whatever the reason', async () => {
    await setStock(10);
    const order = await place([{ itemId: ENSAYMADA, quantity: 4 }], PRICE * 4);
    await as(baristaToken, request(app).post(`/api/v1/staff/orders/${order.body.publicId}/status`).send({ from: 'received', to: 'preparing' }));
    const res = await as(baristaToken, request(app).post(`/api/v1/staff/orders/${order.body.publicId}/status`).send({ from: 'preparing', to: 'cancelled', reason: 'no_show' }));
    expect(res.status).toBe(200);
    expect(await stockOf()).toBe(10);
  });

  it('only once, however many times the cancel is pressed', async () => {
    await setStock(10);
    const order = await place([{ itemId: ENSAYMADA, quantity: 4 }], PRICE * 4);
    await request(app).post(`/api/v1/orders/${order.body.publicId}/cancel`);
    await request(app).post(`/api/v1/orders/${order.body.publicId}/cancel`);
    expect(await stockOf()).toBe(10);
  });

  it('not when the cancel is refused', async () => {
    await setStock(10);
    const order = await place([{ itemId: ENSAYMADA, quantity: 4 }], PRICE * 4);
    await as(baristaToken, request(app).post(`/api/v1/staff/orders/${order.body.publicId}/status`).send({ from: 'received', to: 'preparing' }));
    expect((await request(app).post(`/api/v1/orders/${order.body.publicId}/cancel`)).status).toBe(409);
    expect(await stockOf()).toBe(6);
  });

  it('puts back an item that is not counted any more as nothing', async () => {
    await setStock(10);
    const order = await place([{ itemId: ENSAYMADA, quantity: 4 }], PRICE * 4);
    await setStock(null);
    await request(app).post(`/api/v1/orders/${order.body.publicId}/cancel`);
    expect(await stockOf()).toBeNull();
  });

  it('never goes above the most a count can be', async () => {
    await setStock(10);
    const order = await place([{ itemId: ENSAYMADA, quantity: 4 }], PRICE * 4);
    await setStock(998);
    await request(app).post(`/api/v1/orders/${order.body.publicId}/cancel`);
    expect(await stockOf()).toBe(999);
  });
});

describe('PATCH /api/v1/staff/menu-items/:id (the board)', () => {
  it('lets a barista set a count, with the item and who in the log', async () => {
    const res = await board({ stockQuantity: 12 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: ENSAYMADA, isSoldOut: false, stockQuantity: 12 });
    expect(await stockOf()).toBe(12);
    const [entry] = await db.select().from(auditLog);
    expect(entry).toMatchObject({ staffId: baristaId, entity: 'menu_item', entityId: ENSAYMADA, action: 'update', before: { stockQuantity: null }, after: { stockQuantity: 12 } });
  });

  it('stops counting with null', async () => {
    await setStock(5);
    expect((await board({ stockQuantity: null })).body.stockQuantity).toBeNull();
    expect(await stockOf()).toBeNull();
  });

  it('can change the count and the sold-out switch together', async () => {
    const res = await board({ isSoldOut: true, stockQuantity: 3 });
    expect(res.body).toEqual({ id: ENSAYMADA, isSoldOut: true, stockQuantity: 3 });
  });

  it('logs nothing when nothing changes', async () => {
    await setStock(5);
    await board({ stockQuantity: 5 });
    expect(await db.select().from(auditLog)).toHaveLength(0);
  });

  it('refuses a count that is negative, over 999, fractional or text, and an empty request', async () => {
    for (const stockQuantity of [-1, 1000, 2.5, '7']) expect((await board({ stockQuantity })).status, String(stockQuantity)).toBe(400);
    expect((await board({})).status).toBe(400);
    expect(await stockOf()).toBeNull();
  });
});

describe('GET /api/v1/staff/menu (the board)', () => {
  it('gives the board every item on the menu with its exact count', async () => {
    await setStock(40);
    await db.update(menuItems).set({ isActive: false }).where(eq(menuItems.id, 'pandesal'));
    const res = await as(baristaToken, request(app).get('/api/v1/staff/menu'));
    expect(res.status).toBe(200);
    const body = staffMenuResponseSchema.parse(res.body);
    expect(body.groups.map((group) => group.id)).toEqual(['espresso', 'slow', 'cold', 'bakery']);
    expect(body.items.find((item) => item.id === ENSAYMADA)).toMatchObject({ stockQuantity: 40, isSoldOut: false, groupId: 'bakery' });
    expect(body.items.some((item) => item.id === 'pandesal')).toBe(false);
  });

  it('needs a signed-in person', async () => {
    expect((await request(app).get('/api/v1/staff/menu')).status).toBe(401);
  });
});

describe('the admin and stock', () => {
  const newItem = (extra: object = {}) => ({ groupId: 'bakery', name: 'Scone', description: 'Buttery.', note: null, basePriceCentavos: 9000, look: 'toast', art: 'pastry', coffeeRatio: null, icedOnly: false, options: [], ...extra });

  it('creates an item with a count, or without one', async () => {
    const counted = await admin.post('/menu-items', newItem({ stockQuantity: 24 }));
    expect(adminMenuItemSchema.parse(counted.body)).toMatchObject({ id: 'scone', stockQuantity: 24 });
    const plain = await admin.post('/menu-items', newItem({ name: 'Muffin' }));
    expect(plain.body.stockQuantity).toBeNull();
  });

  it('sets, changes and clears a count, and logs it', async () => {
    const before = adminMenuItemSchema.parse((await admin.get('/menu')).body.items.find((item: { id: string }) => item.id === ENSAYMADA));
    const set = await admin.patch(`/menu-items/${ENSAYMADA}`, { stockQuantity: 30, updatedAt: before.updatedAt });
    expect(set.body.stockQuantity).toBe(30);
    const cleared = await admin.patch(`/menu-items/${ENSAYMADA}`, { stockQuantity: null, updatedAt: set.body.updatedAt });
    expect(cleared.body.stockQuantity).toBeNull();
    const entries = await db.select().from(auditLog).orderBy(auditLog.id);
    expect(entries.map((entry) => [entry.before, entry.after])).toEqual([
      [{ stockQuantity: null }, { stockQuantity: 30 }],
      [{ stockQuantity: 30 }, { stockQuantity: null }],
    ]);
  });

  it('leaves the count alone when an edit does not mention it', async () => {
    await setStock(7);
    const item = (await admin.get('/menu')).body.items.find((candidate: { id: string }) => candidate.id === ENSAYMADA);
    await admin.patch(`/menu-items/${ENSAYMADA}`, { basePriceCentavos: 12000, updatedAt: item.updatedAt });
    expect(await stockOf()).toBe(7);
  });

  it('does not make an open edit form stale when customers buy', async () => {
    await setStock(10);
    const item = (await admin.get('/menu')).body.items.find((candidate: { id: string }) => candidate.id === ENSAYMADA);
    await place([{ itemId: ENSAYMADA, quantity: 2 }], PRICE * 2);
    expect(await stockOf()).toBe(8);

    const res = await admin.patch(`/menu-items/${ENSAYMADA}`, { description: 'Soft, sweet and sugared.', updatedAt: item.updatedAt });
    expect(res.status).toBe(200);
    expect(await stockOf()).toBe(8);
  });

  it('refuses a bad count', async () => {
    const item = (await admin.get('/menu')).body.items.find((candidate: { id: string }) => candidate.id === ENSAYMADA);
    for (const stockQuantity of [-1, 1000, 1.5]) {
      const res = await admin.patch(`/menu-items/${ENSAYMADA}`, { stockQuantity, updatedAt: item.updatedAt });
      expect(res.status, String(stockQuantity)).toBe(400);
      expect(res.body.error.fields.stockQuantity).toBeTruthy();
    }
  });

  it('shows low and sold-out counts on Today', async () => {
    await setStock(2);
    await setStock(1, 'pandesal');
    await setStock(0, 'banana-loaf');
    await setStock(50, 'ube-pandesal');
    const today = adminTodayResponseSchema.parse((await admin.get('/today')).body);
    expect(today.lowStock).toEqual([
      { itemId: 'pandesal', name: 'Pan de sal', remaining: 1 },
      { itemId: ENSAYMADA, name: 'Ensaymada', remaining: 2 },
    ]);
    expect(today.soldOut.map((item) => item.itemId)).toContain('banana-loaf');
    expect(today.lowStock.some((item) => item.itemId === 'banana-loaf')).toBe(false);
  });
});
