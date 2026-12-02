import { adminShopResponseSchema, ordersAffectedDetailsSchema, type OpeningHours } from '@kape/contract';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { auditLog, openingHours, orders, shopClosures } from '../src/db/schema.js';
import { instantAt } from '../src/domain/zonedTime.js';
import { seedDatabase } from '../src/seed/seedDatabase.js';
import { createStaff } from '../src/staff/createStaff.js';
import { connectTestDatabase, emptyAllTables } from './testDatabase.js';

const { db, pool } = connectTestDatabase();

// Saturday 2026-11-28, 09:00 in Manila.
const clock = instantAt('2026-11-28', 9 * 60, 'Asia/Manila');
const app = createApp({ db, frontendOrigins: [], logLevel: 'silent', now: () => clock, ordersPerMinute: 1000, loginAttempts: 1000 });

const PASSWORD = 'correct horse battery';
let bossToken = '';
let baristaToken = '';
let bossId = 0;
const login = async (email: string) => (await request(app).post('/api/v1/staff/login').send({ email, password: PASSWORD })).body.token as string;
const as = (token: string, req: request.Test) => req.set('Authorization', `Bearer ${token}`);
const admin = {
  get: (path: string, token = bossToken) => as(token, request(app).get(`/api/v1/admin${path}`)),
  put: (path: string, body: object, token = bossToken) => as(token, request(app).put(`/api/v1/admin${path}`).send(body)),
  post: (path: string, body: object, token = bossToken) => as(token, request(app).post(`/api/v1/admin${path}`).send(body)),
  del: (path: string, token = bossToken) => as(token, request(app).delete(`/api/v1/admin${path}`)),
};

const shop = async () => adminShopResponseSchema.parse((await admin.get('/shop')).body);
const publicShop = async () => (await request(app).get('/api/v1/shop')).body;
const week = (change: (day: OpeningHours) => OpeningHours = (day) => day) =>
  Array.from({ length: 7 }, (_, weekday) => change({ weekday, opensAt: '05:00', closesAt: '21:00', isClosed: false }));
const saveHours = async (hours: OpeningHours[], extra: object = {}) => admin.put('/opening-hours', { hours, updatedAt: (await shop()).updatedAt, ...extra });

let keyCounter = 0;
/** An order placed for today, then moved to another day and time, so we can test hours for days that cannot be ordered yet. */
async function bookedFor(date: string, hours: number, minutes = 0, name = 'Maria'): Promise<string> {
  const res = await request(app)
    .post('/api/v1/orders')
    .set('Idempotency-Key', `shop-admin-key-${String(++keyCounter).padStart(6, '0')}`)
    .send({ orderType: 'take-out', name, phone: null, pickupAt: instantAt('2026-11-28', 9 * 60 + 15, 'Asia/Manila').toISOString(), lines: [{ itemId: 'latte', quantity: 1 }], expectedTotalCentavos: 17000 });
  expect(res.status).toBe(201);
  await db.update(orders).set({ pickupAt: instantAt(date, hours * 60 + minutes, 'Asia/Manila'), businessDate: date }).where(eq(orders.publicId, res.body.publicId));
  return res.body.publicId as string;
}

beforeEach(async () => {
  await emptyAllTables(pool);
  await seedDatabase(db);
  bossId = (await createStaff(db, { name: 'Boss', email: 'boss@example.com', password: PASSWORD, role: 'manager' })).id;
  await createStaff(db, { name: 'Ana', email: 'ana@example.com', password: PASSWORD, role: 'barista' });
  bossToken = await login('boss@example.com');
  baristaToken = await login('ana@example.com');
});
afterAll(() => pool.end());

describe('access', () => {
  it('turns a barista away', async () => {
    for (const res of await Promise.all([
      admin.get('/shop', baristaToken),
      admin.put('/opening-hours', { hours: week(), updatedAt: clock.toISOString() }, baristaToken),
      admin.post('/closures', { date: '2026-12-25', reason: 'Christmas' }, baristaToken),
      admin.del('/closures/2026-12-25', baristaToken),
    ])) {
      expect(res.status).toBe(403);
    }
  });
});

describe('GET /api/v1/admin/shop', () => {
  it('shows the settings, the week, upcoming closures and a version', async () => {
    await db.insert(shopClosures).values([{ closedOn: '2026-11-20', reason: 'Past' }, { closedOn: '2026-12-25', reason: 'Christmas Day' }]);
    const body = await shop();
    expect(body).toMatchObject({ name: 'Kapé Alas-Singko', timezone: 'Asia/Manila', orderPrefix: 'A5-', slotMinutes: 15, minLeadMinutes: 10, acceptingOrders: true });
    expect(body.openingHours).toHaveLength(7);
    expect(body.openingHours[0]).toEqual({ weekday: 0, opensAt: '05:00', closesAt: '21:00', isClosed: false });
    expect(body.closures).toEqual([{ date: '2026-12-25', reason: 'Christmas Day' }]);
  });
});

describe('PUT /api/v1/admin/opening-hours', () => {
  it('changes the week, and customers see the new hours', async () => {
    const res = await saveHours(week((day) => (day.weekday === 6 ? { ...day, opensAt: '07:00', closesAt: '18:00' } : day)));
    expect(res.status).toBe(200);
    expect(adminShopResponseSchema.parse(res.body).openingHours[6]).toEqual({ weekday: 6, opensAt: '07:00', closesAt: '18:00', isClosed: false });
    expect((await publicShop()).openingHours[6]).toEqual({ weekday: 6, opensAt: '07:00', closesAt: '18:00', isClosed: false });
  });

  it('changes which pickup times customers are offered', async () => {
    await saveHours(week((day) => (day.weekday === 6 ? { ...day, opensAt: '12:00', closesAt: '14:00' } : day)));
    const slots = (await request(app).get('/api/v1/pickup-slots')).body;
    expect(slots.date).toBe('2026-11-28');
    expect(slots.slots[0].pickupAt).toBe(instantAt('2026-11-28', 12 * 60, 'Asia/Manila').toISOString());
    expect(slots.slots.at(-1).pickupAt).toBe(instantAt('2026-11-28', 13 * 60 + 45, 'Asia/Manila').toISOString());
  });

  it('can close a weekday', async () => {
    await saveHours(week((day) => (day.weekday === 6 ? { ...day, isClosed: true } : day)));
    const slots = (await request(app).get('/api/v1/pickup-slots')).body;
    expect(slots.date).toBe('2026-11-29');
  });

  it('moves the version on, and logs only the days that changed', async () => {
    const before = await shop();
    const res = await saveHours(week((day) => (day.weekday === 1 ? { ...day, closesAt: '20:00' } : day)));
    expect(Date.parse(res.body.updatedAt)).toBeGreaterThan(Date.parse(before.updatedAt));
    const [entry] = await db.select().from(auditLog);
    expect(entry).toMatchObject({ staffId: bossId, entity: 'opening_hours', entityId: 'week', action: 'update', before: { Mon: '05:00-21:00' }, after: { Mon: '05:00-20:00' } });
  });

  it('changes nothing, and logs nothing, when the week is the same', async () => {
    const before = await shop();
    const res = await saveHours(week());
    expect(res.status).toBe(200);
    expect(res.body.updatedAt).toBe(before.updatedAt);
    expect(await db.select().from(auditLog)).toHaveLength(0);
  });

  it('refuses a stale edit and says what the shop is now', async () => {
    const loaded = await shop();
    await admin.put('/opening-hours', { hours: week((day) => (day.weekday === 1 ? { ...day, closesAt: '20:00' } : day)), updatedAt: loaded.updatedAt });
    const stale = await admin.put('/opening-hours', { hours: week((day) => (day.weekday === 2 ? { ...day, closesAt: '19:00' } : day)), updatedAt: loaded.updatedAt });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('EDIT_CONFLICT');
    expect(stale.body.error.details.current.openingHours[1].closesAt).toBe('20:00');
  });

  it('counts a barista pausing orders as a change to the shop', async () => {
    const loaded = await shop();
    await as(baristaToken, request(app).patch('/api/v1/staff/shop').send({ acceptingOrders: false }));
    expect((await admin.put('/opening-hours', { hours: week((day) => (day.weekday === 1 ? { ...day, closesAt: '20:00' } : day)), updatedAt: loaded.updatedAt })).status).toBe(409);
  });

  describe('bad weeks', () => {
    const cases: [string, (day: OpeningHours) => OpeningHours | null][] = [
      ['closing before opening', (day) => (day.weekday === 1 ? { ...day, opensAt: '18:00', closesAt: '09:00' } : day)],
      ['closing at opening', (day) => (day.weekday === 1 ? { ...day, closesAt: '05:00' } : day)],
      ['a time that is not a time', (day) => (day.weekday === 1 ? { ...day, opensAt: '5am' } : day)],
    ];
    for (const [label, change] of cases) {
      it(`refuses ${label}`, async () => {
        const res = await saveHours(week(change as (day: OpeningHours) => OpeningHours));
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION');
        expect(await db.select().from(auditLog)).toHaveLength(0);
      });
    }

    it('refuses a week with a day missing or repeated', async () => {
      expect((await saveHours(week().slice(0, 6))).status).toBe(400);
      expect((await saveHours(week().map((day) => (day.weekday === 6 ? { ...day, weekday: 5 } : day)))).status).toBe(400);
    });

    it('leaves the old hours in place', async () => {
      await saveHours(week((day) => (day.weekday === 1 ? { ...day, opensAt: '18:00', closesAt: '09:00' } : day)));
      expect((await db.select().from(openingHours).where(eq(openingHours.weekday, 1)))[0]?.closesAt).toBe('21:00:00');
    });
  });

  describe('booked orders', () => {
    it('lists the orders that would fall outside the new hours, and saves nothing', async () => {
      const late = await bookedFor('2026-12-05', 18, 30, 'Late Lara');
      await bookedFor('2026-12-05', 10, 0, 'Fine Fred');

      const res = await saveHours(week((day) => (day.weekday === 6 ? { ...day, closesAt: '17:00' } : day)));
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('ORDERS_AFFECTED');
      const details = ordersAffectedDetailsSchema.parse(res.body.error.details);
      expect(details.orders.map((order) => [order.publicId, order.name, order.status])).toEqual([[late, 'Late Lara', 'received']]);
      expect((await shop()).openingHours[6]?.closesAt).toBe('21:00');
    });

    it('saves when the same change is sent again with confirm, and does not cancel anything', async () => {
      const late = await bookedFor('2026-12-05', 18, 30);
      const hours = week((day) => (day.weekday === 6 ? { ...day, closesAt: '17:00' } : day));
      expect((await saveHours(hours)).status).toBe(409);
      expect((await saveHours(hours, { confirm: true })).status).toBe(200);
      expect((await shop()).openingHours[6]?.closesAt).toBe('17:00');
      expect((await db.select().from(orders).where(eq(orders.publicId, late)))[0]?.status).toBe('received');
    });

    it('lists orders on a day that is now closed', async () => {
      await bookedFor('2026-12-05', 9);
      const res = await saveHours(week((day) => (day.weekday === 6 ? { ...day, isClosed: true } : day)));
      expect(res.status).toBe(409);
      expect(res.body.error.details.orders).toHaveLength(1);
    });

    it('ignores orders that are done, cancelled or already in the past', async () => {
      const collected = await bookedFor('2026-12-05', 18, 30);
      const cancelled = await bookedFor('2026-12-05', 19, 0);
      const past = await bookedFor('2026-11-20', 19, 0);
      await db.update(orders).set({ status: 'collected' }).where(eq(orders.publicId, collected));
      await db.update(orders).set({ status: 'cancelled', cancelReason: 'other' }).where(eq(orders.publicId, cancelled));
      expect(past).toBeTruthy();
      expect((await saveHours(week((day) => (day.weekday === 6 ? { ...day, closesAt: '17:00' } : day)))).status).toBe(200);
    });

    it('does not warn about orders that still fit', async () => {
      await bookedFor('2026-12-05', 18, 30);
      expect((await saveHours(week((day) => (day.weekday === 6 ? { ...day, closesAt: '19:00' } : day)))).status).toBe(200);
    });

    it('treats the last slot as inside and the closing time itself as outside', async () => {
      await bookedFor('2026-12-05', 18, 45);
      expect((await saveHours(week((day) => (day.weekday === 6 ? { ...day, closesAt: '19:00' } : day)))).status).toBe(200);
      await bookedFor('2026-12-12', 19, 0);
      expect((await saveHours(week((day) => (day.weekday === 6 ? { ...day, closesAt: '19:00', opensAt: '06:00' } : day)))).status).toBe(409);
    });
  });
});

describe('POST /api/v1/admin/closures', () => {
  it('closes a day, and customers see it', async () => {
    const res = await admin.post('/closures', { date: '2026-12-25', reason: '  Christmas Day ' });
    expect(res.status).toBe(201);
    expect(adminShopResponseSchema.parse(res.body).closures).toEqual([{ date: '2026-12-25', reason: 'Christmas Day' }]);
    expect((await publicShop()).closures).toEqual([{ date: '2026-12-25', reason: 'Christmas Day' }]);
  });

  it('can close today', async () => {
    expect((await admin.post('/closures', { date: '2026-11-28', reason: 'Power cut' })).status).toBe(201);
    expect((await request(app).get('/api/v1/pickup-slots')).body.date).toBe('2026-11-29');
  });

  it('records who closed it and why', async () => {
    await admin.post('/closures', { date: '2026-12-25', reason: 'Christmas Day' });
    const [entry] = await db.select().from(auditLog);
    expect(entry).toMatchObject({ staffId: bossId, entity: 'closure', entityId: '2026-12-25', action: 'create', after: { reason: 'Christmas Day' } });
  });

  it('refuses a day that has passed, a day already closed, and bad input', async () => {
    expect((await admin.post('/closures', { date: '2026-11-27', reason: 'Too late' })).body.error.fields.date).toMatch(/passed/);
    await admin.post('/closures', { date: '2026-12-25', reason: 'Christmas Day' });
    const twice = await admin.post('/closures', { date: '2026-12-25', reason: 'Again' });
    expect(twice.status).toBe(409);
    expect(twice.body.error.fields.date).toBeTruthy();
    expect((await admin.post('/closures', { date: 'christmas', reason: 'x' })).status).toBe(400);
    expect((await admin.post('/closures', { date: '2026-12-26', reason: '   ' })).status).toBe(400);
    expect((await admin.post('/closures', { date: '2026-12-26', reason: 'x'.repeat(61) })).status).toBe(400);
    expect(await db.select().from(shopClosures)).toHaveLength(1);
  });

  it('lists the orders booked that day, and closes only when confirmed', async () => {
    const booked = await bookedFor('2026-12-05', 10, 0, 'Dina');
    await bookedFor('2026-12-06', 10, 0, 'Another day');

    const res = await admin.post('/closures', { date: '2026-12-05', reason: 'Event' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ORDERS_AFFECTED');
    expect(ordersAffectedDetailsSchema.parse(res.body.error.details).orders.map((order) => order.publicId)).toEqual([booked]);
    expect(await db.select().from(shopClosures)).toHaveLength(0);

    expect((await admin.post('/closures', { date: '2026-12-05', reason: 'Event', confirm: true })).status).toBe(201);
    expect((await db.select().from(orders).where(eq(orders.publicId, booked)))[0]?.status).toBe('received');
  });
});

describe('DELETE /api/v1/admin/closures/:date', () => {
  it('opens the shop again, and logs what was removed', async () => {
    await admin.post('/closures', { date: '2026-12-25', reason: 'Christmas Day' });
    const res = await admin.del('/closures/2026-12-25');
    expect(res.status).toBe(200);
    expect(adminShopResponseSchema.parse(res.body).closures).toEqual([]);
    const entries = await db.select().from(auditLog).orderBy(auditLog.id);
    expect(entries.map((entry) => [entry.action, entry.before, entry.after])).toEqual([['create', null, { reason: 'Christmas Day' }], ['delete', { reason: 'Christmas Day' }, null]]);
  });

  it('refuses a day that has passed, an unknown day and a bad date', async () => {
    await db.insert(shopClosures).values({ closedOn: '2026-11-20', reason: 'Old' });
    expect((await admin.del('/closures/2026-11-20')).status).toBe(400);
    expect((await admin.del('/closures/2026-12-25')).status).toBe(404);
    expect((await admin.del('/closures/christmas')).status).toBe(404);
    expect(await db.select().from(shopClosures)).toHaveLength(1);
  });
});
