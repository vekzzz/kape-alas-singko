import {
  adminStaffCreateResponseSchema,
  adminStaffListResponseSchema,
  adminStaffSchema,
  adminTodayResponseSchema,
  auditResponseSchema,
  type AdminStaff,
  type CreateOrderRequest,
} from '@kape/contract';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { auditLog, orders, staff, staffSessions } from '../src/db/schema.js';
import { instantAt } from '../src/domain/zonedTime.js';
import { seedDatabase } from '../src/seed/seedDatabase.js';
import { createStaff } from '../src/staff/createStaff.js';
import { connectTestDatabase, emptyAllTables } from './testDatabase.js';

const { db, pool } = connectTestDatabase();

// Saturday 2026-11-28, 09:00 in Manila.
const clock = instantAt('2026-11-28', 9 * 60, 'Asia/Manila');
const slot = (hours: number, minutes: number) => instantAt('2026-11-28', hours * 60 + minutes, 'Asia/Manila').toISOString();
const app = createApp({ db, frontendOrigins: [], logLevel: 'silent', now: () => clock, ordersPerMinute: 1000, loginAttempts: 1000 });

const PASSWORD = 'correct horse battery';
let bossToken = '';
let baristaToken = '';
let bossId = 0;
let anaId = 0;

const login = async (email: string, password = PASSWORD) => (await request(app).post('/api/v1/staff/login').send({ email, password })).body.token as string;
const as = (token: string, req: request.Test) => req.set('Authorization', `Bearer ${token}`);
const admin = {
  get: (path: string, token = bossToken) => as(token, request(app).get(`/api/v1/admin${path}`)),
  post: (path: string, body: object = {}, token = bossToken) => as(token, request(app).post(`/api/v1/admin${path}`).send(body)),
  patch: (path: string, body: object, token = bossToken) => as(token, request(app).patch(`/api/v1/admin${path}`).send(body)),
};

async function accounts(): Promise<AdminStaff[]> {
  return adminStaffListResponseSchema.parse((await admin.get('/staff')).body).staff;
}
const account = async (id: number) => {
  const found = (await accounts()).find((member) => member.id === id);
  if (!found) throw new Error(`No account ${id}`);
  return found;
};

let keyCounter = 0;
async function placeOrder(overrides: Partial<CreateOrderRequest> = {}) {
  const res = await request(app)
    .post('/api/v1/orders')
    .set('Idempotency-Key', `admin-key-${String(++keyCounter).padStart(6, '0')}`)
    .send({ orderType: 'take-out', name: 'Maria', phone: null, pickupAt: slot(9, 15), lines: [{ itemId: 'latte', quantity: 1 }], expectedTotalCentavos: 17000, ...overrides });
  expect(res.status).toBe(201);
  return res.body.publicId as string;
}

beforeEach(async () => {
  await emptyAllTables(pool);
  await seedDatabase(db);
  bossId = (await createStaff(db, { name: 'Boss', email: 'boss@example.com', password: PASSWORD, role: 'manager' })).id;
  anaId = (await createStaff(db, { name: 'Ana', email: 'ana@example.com', password: PASSWORD, role: 'barista' })).id;
  bossToken = await login('boss@example.com');
  baristaToken = await login('ana@example.com');
});
afterAll(() => pool.end());

describe('who may use /admin', () => {
  it('turns away someone who is not signed in', async () => {
    const res = await request(app).get('/api/v1/admin/today');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('turns away a barista with 403, on every admin route', async () => {
    const calls = [
      admin.get('/today', baristaToken),
      admin.get('/staff', baristaToken),
      admin.post('/staff', { name: 'X', email: 'x@example.com', role: 'barista' }, baristaToken),
      admin.patch(`/staff/${anaId}`, { role: 'manager', updatedAt: new Date().toISOString() }, baristaToken),
      admin.post(`/staff/${bossId}/reset-password`, {}, baristaToken),
      admin.get('/audit', baristaToken),
    ];
    for (const res of await Promise.all(calls)) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }
    expect(await db.select().from(auditLog)).toHaveLength(0);
  });

  it('lets a manager in', async () => {
    expect((await admin.get('/today')).status).toBe(200);
  });

  it('follows a role change straight away, without a new sign-in', async () => {
    await db.update(staff).set({ role: 'barista' }).where(eq(staff.id, bossId));
    expect((await admin.get('/today')).status).toBe(403);
  });
});

describe('GET /api/v1/admin/staff', () => {
  it('lists every account, switched off or not, without password hashes', async () => {
    await db.update(staff).set({ isActive: false }).where(eq(staff.id, anaId));
    const res = await admin.get('/staff');
    const list = adminStaffListResponseSchema.parse(res.body).staff;

    expect(list.map((member) => member.name)).toEqual(['Ana', 'Boss']);
    expect(list.find((member) => member.id === anaId)).toMatchObject({ email: 'ana@example.com', role: 'barista', isActive: false });
    expect(JSON.stringify(res.body)).not.toMatch(/argon2|passwordHash|password_hash/);
  });
});

describe('POST /api/v1/admin/staff', () => {
  it('creates an account with a password the server made, shown once', async () => {
    const res = await admin.post('/staff', { name: '  Carlo ', email: 'Carlo@Example.com', role: 'barista' });
    expect(res.status).toBe(201);
    const { staff: created, password } = adminStaffCreateResponseSchema.parse(res.body);

    expect(created).toMatchObject({ name: 'Carlo', email: 'carlo@example.com', role: 'barista', isActive: true });
    expect(password.length).toBeGreaterThanOrEqual(16);
    expect(await login('carlo@example.com', password)).toBeTruthy();

    const [row] = await db.select().from(staff).where(eq(staff.id, created.id));
    expect(row?.passwordHash).toMatch(/^\$argon2id\$/);
    expect(row?.passwordHash).not.toContain(password);
    expect(JSON.stringify((await admin.get('/staff')).body)).not.toContain(password);
  });

  it('makes a different password each time', async () => {
    const first = adminStaffCreateResponseSchema.parse((await admin.post('/staff', { name: 'A', email: 'a@example.com', role: 'barista' })).body);
    const second = adminStaffCreateResponseSchema.parse((await admin.post('/staff', { name: 'B', email: 'b@example.com', role: 'barista' })).body);
    expect(first.password).not.toBe(second.password);
  });

  it('refuses an email that is already used, whatever its case', async () => {
    const res = await admin.post('/staff', { name: 'Another Ana', email: 'ANA@example.com', role: 'barista' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
    expect(res.body.error.fields.email).toBeTruthy();
    expect(await accounts()).toHaveLength(2);
  });

  it('names the fields of a bad request', async () => {
    const res = await admin.post('/staff', { name: '', email: 'nope', role: 'owner' });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.error.fields).sort()).toEqual(['email', 'name', 'role']);
  });

  it('writes the audit entry in the same step, without the password', async () => {
    const { staff: created, password } = adminStaffCreateResponseSchema.parse((await admin.post('/staff', { name: 'Carlo', email: 'carlo@example.com', role: 'barista' })).body);
    const [entry] = await db.select().from(auditLog);
    expect(entry).toMatchObject({ staffId: bossId, entity: 'staff', entityId: String(created.id), action: 'create', before: null });
    expect(entry?.after).toEqual({ name: 'Carlo', email: 'carlo@example.com', role: 'barista', isActive: true });
    expect(JSON.stringify(entry)).not.toContain(password);
  });
});

describe('PATCH /api/v1/admin/staff/:id', () => {
  it('edits name, email and role, and moves the version on', async () => {
    const before = await account(anaId);
    const res = await admin.patch(`/staff/${anaId}`, { name: 'Ana Reyes', email: 'Ana.Reyes@example.com', role: 'manager', updatedAt: before.updatedAt });
    expect(res.status).toBe(200);
    const after = adminStaffSchema.parse(res.body);

    expect(after).toMatchObject({ name: 'Ana Reyes', email: 'ana.reyes@example.com', role: 'manager', isActive: true });
    expect(Date.parse(after.updatedAt)).toBeGreaterThan(Date.parse(before.updatedAt));
  });

  it('records only what changed, before and after', async () => {
    const before = await account(anaId);
    await admin.patch(`/staff/${anaId}`, { name: 'Ana', role: 'manager', updatedAt: before.updatedAt });

    const [entry] = await db.select().from(auditLog);
    expect(entry).toMatchObject({ staffId: bossId, entity: 'staff', entityId: String(anaId), action: 'update', before: { role: 'barista' }, after: { role: 'manager' } });
  });

  it('refuses an edit made on a stale version, and says what the account is now', async () => {
    const loaded = await account(anaId);
    expect((await admin.patch(`/staff/${anaId}`, { name: 'Ana B', updatedAt: loaded.updatedAt })).status).toBe(200);

    const stale = await admin.patch(`/staff/${anaId}`, { name: 'Ana C', updatedAt: loaded.updatedAt });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('EDIT_CONFLICT');
    expect(stale.body.error.details.current).toMatchObject({ id: anaId, name: 'Ana B' });
    expect((await account(anaId)).name).toBe('Ana B');
  });

  it('lets two edits in a row through when each uses the version it just got', async () => {
    const first = adminStaffSchema.parse((await admin.patch(`/staff/${anaId}`, { name: 'One', updatedAt: (await account(anaId)).updatedAt })).body);
    const second = await admin.patch(`/staff/${anaId}`, { name: 'Two', updatedAt: first.updatedAt });
    expect(second.status).toBe(200);
    expect(Date.parse(second.body.updatedAt)).toBeGreaterThan(Date.parse(first.updatedAt));
  });

  it('changes nothing, and logs nothing, when the account already looks like the request', async () => {
    const before = await account(anaId);
    const res = await admin.patch(`/staff/${anaId}`, { name: before.name, role: before.role, updatedAt: before.updatedAt });
    expect(res.status).toBe(200);
    expect(res.body.updatedAt).toBe(before.updatedAt);
    expect(await db.select().from(auditLog)).toHaveLength(0);
  });

  it('refuses an email another account uses', async () => {
    const res = await admin.patch(`/staff/${anaId}`, { email: 'boss@example.com', updatedAt: (await account(anaId)).updatedAt });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('refuses an empty edit, a bad id and an unknown account', async () => {
    const updatedAt = (await account(anaId)).updatedAt;
    expect((await admin.patch(`/staff/${anaId}`, { updatedAt })).status).toBe(400);
    expect((await admin.patch('/staff/abc', { name: 'X', updatedAt })).status).toBe(404);
    expect((await admin.patch('/staff/9999', { name: 'X', updatedAt })).status).toBe(404);
  });

  describe('switching someone off', () => {
    it('ends their sessions at once, and they cannot sign in again', async () => {
      const res = await admin.patch(`/staff/${anaId}`, { isActive: false, updatedAt: (await account(anaId)).updatedAt });
      expect(res.status).toBe(200);

      expect((await as(baristaToken, request(app).get('/api/v1/staff/me'))).status).toBe(401);
      const sessions = await db.select().from(staffSessions).where(eq(staffSessions.staffId, anaId));
      expect(sessions.every((session) => session.revokedAt !== null)).toBe(true);
      expect((await request(app).post('/api/v1/staff/login').send({ email: 'ana@example.com', password: PASSWORD })).status).toBe(401);
    });

    it('lets them back in when switched on again', async () => {
      await admin.patch(`/staff/${anaId}`, { isActive: false, updatedAt: (await account(anaId)).updatedAt });
      await admin.patch(`/staff/${anaId}`, { isActive: true, updatedAt: (await account(anaId)).updatedAt });
      expect(await login('ana@example.com')).toBeTruthy();
    });

    it('never lets a manager switch themselves off or give up their role', async () => {
      await admin.post('/staff', { name: 'Second', email: 'second@example.com', role: 'manager' });
      const me = await account(bossId);

      for (const change of [{ isActive: false }, { role: 'barista' }]) {
        const res = await admin.patch(`/staff/${bossId}`, { ...change, updatedAt: me.updatedAt });
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('LAST_MANAGER');
      }
      expect((await account(bossId)).isActive).toBe(true);
    });

    it('lets one manager switch off another while a third remains', async () => {
      const second = adminStaffCreateResponseSchema.parse((await admin.post('/staff', { name: 'Second', email: 'second@example.com', role: 'manager' })).body);
      const res = await admin.patch(`/staff/${second.staff.id}`, { isActive: false, updatedAt: second.staff.updatedAt });
      expect(res.status).toBe(200);
    });

    it('never leaves the shop with no active manager', async () => {
      const second = adminStaffCreateResponseSchema.parse((await admin.post('/staff', { name: 'Second', email: 'second@example.com', role: 'manager' })).body);
      const secondToken = await login('second@example.com', second.password);

      // The first manager switches the second off; the second (now with a dead session) cannot hit back.
      expect((await admin.patch(`/staff/${second.staff.id}`, { isActive: false, updatedAt: second.staff.updatedAt })).status).toBe(200);
      expect((await admin.patch(`/staff/${bossId}`, { isActive: false, updatedAt: (await account(bossId)).updatedAt }, secondToken)).status).toBe(401);
      expect((await accounts()).filter((member) => member.role === 'manager' && member.isActive)).toHaveLength(1);
    });

    it('holds when two managers switch each other off at the same moment', async () => {
      const second = adminStaffCreateResponseSchema.parse((await admin.post('/staff', { name: 'Second', email: 'second@example.com', role: 'manager' })).body);
      const secondToken = await login('second@example.com', second.password);
      const boss = await account(bossId);

      const answers = await Promise.all([
        admin.patch(`/staff/${second.staff.id}`, { isActive: false, updatedAt: second.staff.updatedAt }, bossToken),
        admin.patch(`/staff/${bossId}`, { isActive: false, updatedAt: boss.updatedAt }, secondToken),
      ]);

      expect(answers.map((answer) => answer.status).sort()).not.toEqual([200, 200]);
      const active = await db.select().from(staff).where(eq(staff.isActive, true));
      expect(active.filter((member) => member.role === 'manager').length).toBeGreaterThanOrEqual(1);
    });
  });
});

describe('POST /api/v1/admin/staff/:id/reset-password', () => {
  it('gives a new password once, signs the person out and keeps the value out of the log', async () => {
    const res = await admin.post(`/staff/${anaId}/reset-password`);
    expect(res.status).toBe(200);
    const { password } = res.body as { password: string };

    expect(password).not.toBe(PASSWORD);
    expect((await as(baristaToken, request(app).get('/api/v1/staff/me'))).status).toBe(401);
    expect((await request(app).post('/api/v1/staff/login').send({ email: 'ana@example.com', password: PASSWORD })).status).toBe(401);
    expect(await login('ana@example.com', password)).toBeTruthy();

    const entries = await db.select().from(auditLog);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ staffId: bossId, entity: 'staff', entityId: String(anaId), action: 'reset_password', before: null, after: null });
    expect(JSON.stringify(entries)).not.toContain(password);
  });

  it('sends a manager to "change my password" for their own account', async () => {
    expect((await admin.post(`/staff/${bossId}/reset-password`)).status).toBe(400);
    expect(await login('boss@example.com')).toBeTruthy();
  });

  it('says 404 for an unknown account', async () => {
    expect((await admin.post('/staff/9999/reset-password')).status).toBe(404);
  });

  it('sets the password the manager chose, signs the person out and keeps the value out of the log', async () => {
    const chosen = 'a manager picked this';
    const res = await admin.post(`/staff/${anaId}/reset-password`, { password: chosen });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ password: chosen });

    expect((await as(baristaToken, request(app).get('/api/v1/staff/me'))).status).toBe(401);
    expect((await request(app).post('/api/v1/staff/login').send({ email: 'ana@example.com', password: PASSWORD })).status).toBe(401);
    expect(await login('ana@example.com', chosen)).toBeTruthy();

    const entries = await db.select().from(auditLog);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ staffId: bossId, entity: 'staff', entityId: String(anaId), action: 'reset_password', before: null, after: null });
    expect(JSON.stringify(entries)).not.toContain(chosen);
  });

  it('turns down a chosen password that is too short, and leaves the old one working', async () => {
    const res = await admin.post(`/staff/${anaId}/reset-password`, { password: 'short' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION');
    expect(await login('ana@example.com')).toBeTruthy();
    expect(await db.select().from(auditLog)).toHaveLength(0);
  });

  it('still makes a random password when the POST has no body at all', async () => {
    const res = await as(bossToken, request(app).post(`/api/v1/admin/staff/${anaId}/reset-password`));
    expect(res.status).toBe(200);
    expect(await login('ana@example.com', (res.body as { password: string }).password)).toBeTruthy();
  });

  it("does not let a barista set someone else's password", async () => {
    const res = await admin.post(`/staff/${bossId}/reset-password`, { password: 'a manager picked this' }, baristaToken);
    expect(res.status).toBe(403);
    expect(await login('boss@example.com')).toBeTruthy();
  });
});

describe('POST /api/v1/staff/me/password', () => {
  const change = (token: string, body: object) => as(token, request(app).post('/api/v1/staff/me/password').send(body));

  it('changes the password for any role, keeps this session, and signs the other devices out', async () => {
    const otherDevice = await login('ana@example.com');
    const res = await change(baristaToken, { currentPassword: PASSWORD, newPassword: 'a brand new passphrase' });
    expect(res.status).toBe(200);

    expect((await as(baristaToken, request(app).get('/api/v1/staff/me'))).status).toBe(200);
    expect((await as(otherDevice, request(app).get('/api/v1/staff/me'))).status).toBe(401);
    expect((await request(app).post('/api/v1/staff/login').send({ email: 'ana@example.com', password: PASSWORD })).status).toBe(401);
    expect(await login('ana@example.com', 'a brand new passphrase')).toBeTruthy();

    const [entry] = await db.select().from(auditLog);
    expect(entry).toMatchObject({ staffId: anaId, entity: 'staff', entityId: String(anaId), action: 'change_password', before: null, after: null });
  });

  it('refuses a wrong current password, naming the field', async () => {
    const res = await change(baristaToken, { currentPassword: 'not it at all', newPassword: 'a brand new passphrase' });
    expect(res.status).toBe(400);
    expect(res.body.error.fields.currentPassword).toBeTruthy();
    expect(await login('ana@example.com')).toBeTruthy();
    expect(await db.select().from(auditLog)).toHaveLength(0);
  });

  it('refuses a short new password', async () => {
    const res = await change(baristaToken, { currentPassword: PASSWORD, newPassword: 'short' });
    expect(res.status).toBe(400);
    expect(res.body.error.fields.newPassword).toBeTruthy();
  });

  it('needs a signed-in person', async () => {
    expect((await request(app).post('/api/v1/staff/me/password').send({ currentPassword: PASSWORD, newPassword: 'a brand new passphrase' })).status).toBe(401);
  });
});

describe('the board writes to the audit log too', () => {
  const board = (token: string) => ({
    patch: (path: string, body: object) => as(token, request(app).patch(`/api/v1/staff${path}`).send(body)),
  });

  it('records a sold-out switch by a barista, with the item and who', async () => {
    expect((await board(baristaToken).patch('/menu-items/latte', { isSoldOut: true })).status).toBe(200);
    const [entry] = await db.select().from(auditLog);
    expect(entry).toMatchObject({ staffId: anaId, entity: 'menu_item', entityId: 'latte', action: 'update', before: { isSoldOut: false }, after: { isSoldOut: true } });
  });

  it('records pausing and resuming orders', async () => {
    await board(baristaToken).patch('/shop', { acceptingOrders: false });
    await board(baristaToken).patch('/shop', { acceptingOrders: true });
    const entries = await db.select().from(auditLog);
    expect(entries.map((entry) => [entry.entity, entry.entityId, entry.before, entry.after])).toEqual([
      ['shop', '1', { acceptingOrders: true }, { acceptingOrders: false }],
      ['shop', '1', { acceptingOrders: false }, { acceptingOrders: true }],
    ]);
  });

  it('does not log a switch that changes nothing', async () => {
    await board(baristaToken).patch('/menu-items/latte', { isSoldOut: false });
    await board(baristaToken).patch('/shop', { acceptingOrders: true });
    expect(await db.select().from(auditLog)).toHaveLength(0);
  });

  it('does not log a switch for an item that does not exist', async () => {
    expect((await board(baristaToken).patch('/menu-items/no-such-item', { isSoldOut: true })).status).toBe(404);
    expect(await db.select().from(auditLog)).toHaveLength(0);
  });
});

describe('GET /api/v1/admin/audit', () => {
  async function makeHistory(count: number) {
    for (let i = 0; i < count; i += 1) await db.insert(auditLog).values({ staffId: i % 2 === 0 ? bossId : anaId, entity: i % 2 === 0 ? 'staff' : 'menu_item', entityId: String(i), action: 'update', before: { n: i }, after: { n: i + 1 } });
  }

  it('lists changes newest first with who made them', async () => {
    await admin.post('/staff', { name: 'Carlo', email: 'carlo@example.com', role: 'barista' });
    await as(baristaToken, request(app).patch('/api/v1/staff/shop').send({ acceptingOrders: false }));

    const body = auditResponseSchema.parse((await admin.get('/audit')).body);
    expect(body.entries.map((entry) => [entry.staff.name, entry.entity, entry.action])).toEqual([
      ['Ana', 'shop', 'update'],
      ['Boss', 'staff', 'create'],
    ]);
    expect(body.nextCursor).toBeNull();
  });

  it('pages 50 at a time with a cursor that picks up where it stopped', async () => {
    await makeHistory(120);

    const first = auditResponseSchema.parse((await admin.get('/audit')).body);
    expect(first.entries).toHaveLength(50);
    expect(first.nextCursor).toBeTruthy();

    const second = auditResponseSchema.parse((await admin.get(`/audit?cursor=${first.nextCursor}`)).body);
    expect(second.entries).toHaveLength(50);
    const third = auditResponseSchema.parse((await admin.get(`/audit?cursor=${second.nextCursor}`)).body);
    expect(third.entries).toHaveLength(20);
    expect(third.nextCursor).toBeNull();

    const ids = [...first.entries, ...second.entries, ...third.entries].map((entry) => entry.id);
    expect(new Set(ids).size).toBe(120);
    expect(ids).toEqual([...ids].sort((a, b) => b - a));
  });

  it('filters by person and by what was changed', async () => {
    await makeHistory(10);
    const byAna = auditResponseSchema.parse((await admin.get(`/audit?staffId=${anaId}`)).body);
    expect(byAna.entries).toHaveLength(5);
    expect(byAna.entries.every((entry) => entry.staff.id === anaId)).toBe(true);

    const items = auditResponseSchema.parse((await admin.get('/audit?entity=menu_item')).body);
    expect(items.entries).toHaveLength(5);
    expect(items.entries.every((entry) => entry.entity === 'menu_item')).toBe(true);
  });

  it('filters by shop-local dates, both ends included', async () => {
    await makeHistory(3);
    const [first, second, third] = await db.select().from(auditLog).orderBy(auditLog.id);
    await db.update(auditLog).set({ at: instantAt('2026-11-26', 23 * 60 + 59, 'Asia/Manila') }).where(eq(auditLog.id, first!.id));
    await db.update(auditLog).set({ at: instantAt('2026-11-27', 0, 'Asia/Manila') }).where(eq(auditLog.id, second!.id));
    await db.update(auditLog).set({ at: instantAt('2026-11-27', 23 * 60 + 59, 'Asia/Manila') }).where(eq(auditLog.id, third!.id));

    const day = auditResponseSchema.parse((await admin.get('/audit?from=2026-11-27&to=2026-11-27')).body);
    expect(day.entries.map((entry) => entry.id).sort()).toEqual([second!.id, third!.id].sort());
  });

  it('refuses a bad filter or cursor', async () => {
    expect((await admin.get('/audit?entity=unicorn')).status).toBe(400);
    expect((await admin.get('/audit?from=yesterday')).status).toBe(400);
    expect((await admin.get('/audit?cursor=%21%21')).status).toBe(400);
  });
});

describe('GET /api/v1/admin/today', () => {
  const baristaPost = (path: string, body: object) => as(baristaToken, request(app).post(`/api/v1/staff${path}`).send(body));

  it('is quiet on a day with no orders', async () => {
    const today = adminTodayResponseSchema.parse((await admin.get('/today')).body);
    expect(today).toMatchObject({ date: '2026-11-28', acceptingOrders: true, orders: 0, open: 0, revenueCentavos: 0, unpaidCollected: 0 });
  });

  it('counts the day: open orders, paid takings, unpaid collected, and not cancelled ones', async () => {
    const waiting = await placeOrder();
    const making = await placeOrder({ pickupAt: slot(9, 30) });
    const paid = await placeOrder({ pickupAt: slot(9, 45), lines: [{ itemId: 'latte', quantity: 2 }], expectedTotalCentavos: 34000 });
    const unpaid = await placeOrder({ pickupAt: slot(10, 0) });
    const cancelled = await placeOrder({ pickupAt: slot(10, 15) });
    const tomorrow = await placeOrder({ pickupAt: slot(10, 30) });
    await db.update(orders).set({ businessDate: '2026-11-29' }).where(eq(orders.publicId, tomorrow));
    expect(waiting).toBeTruthy();

    await baristaPost(`/orders/${making}/status`, { from: 'received', to: 'preparing' });
    for (const id of [paid, unpaid]) {
      for (const [from, to] of [['received', 'preparing'], ['preparing', 'ready'], ['ready', 'collected']]) await baristaPost(`/orders/${id}/status`, { from, to });
    }
    await baristaPost(`/orders/${paid}/payment`, { method: 'cash' });
    await baristaPost(`/orders/${cancelled}/status`, { from: 'received', to: 'cancelled', reason: 'no_show' });

    const today = adminTodayResponseSchema.parse((await admin.get('/today')).body);
    expect(today).toMatchObject({ orders: 4, open: 2, revenueCentavos: 34000, unpaidCollected: 1 });
  });

  it('lists what is sold out, and whether orders are paused', async () => {
    await as(baristaToken, request(app).patch('/api/v1/staff/menu-items/latte').send({ isSoldOut: true }));
    await as(baristaToken, request(app).patch('/api/v1/staff/shop').send({ acceptingOrders: false }));

    const today = adminTodayResponseSchema.parse((await admin.get('/today')).body);
    expect(today.acceptingOrders).toBe(false);
    expect(today.soldOut).toContainEqual({ itemId: 'latte', name: 'Latte' });
    expect(today.soldOut.map((item) => item.name)).toEqual([...today.soldOut.map((item) => item.name)].sort());
  });
});
