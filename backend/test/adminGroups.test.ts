import { adminMenuGroupSchema, adminMenuResponseSchema, adminOptionValueSchema, menuResponseSchema, type AdminMenuGroup } from '@kape/contract';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { auditLog, menuGroups, menuItems, optionValues } from '../src/db/schema.js';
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
let bossId = 0;

const login = async (email: string) => (await request(app).post('/api/v1/staff/login').send({ email, password: PASSWORD })).body.token as string;
const as = (token: string, req: request.Test) => req.set('Authorization', `Bearer ${token}`);
const admin = {
  get: (path: string, token = bossToken) => as(token, request(app).get(`/api/v1/admin${path}`)),
  post: (path: string, body: object = {}, token = bossToken) => as(token, request(app).post(`/api/v1/admin${path}`).send(body)),
  patch: (path: string, body: object, token = bossToken) => as(token, request(app).patch(`/api/v1/admin${path}`).send(body)),
};

const menu = async () => adminMenuResponseSchema.parse((await admin.get('/menu')).body);
const publicMenu = async () => menuResponseSchema.parse((await request(app).get('/api/v1/menu')).body);
async function group(id: string): Promise<AdminMenuGroup> {
  const found = (await menu()).groups.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`No group ${id}`);
  return found;
}
const activeOrder = async (list: 'morning' | 'afternoon') =>
  (await menu()).groups
    .filter((candidate) => candidate.isActive)
    .sort((a, b) => (list === 'morning' ? a.morningPosition - b.morningPosition : a.afternoonPosition - b.afternoonPosition))
    .map((candidate) => candidate.id);
async function value(groupId: string, code: string) {
  const found = (await menu()).optionGroups.find((candidate) => candidate.id === groupId)?.values.find((candidate) => candidate.code === code);
  if (!found) throw new Error(`No ${groupId} value ${code}`);
  return found;
}

async function archiveAllItemsIn(groupId: string) {
  await db.update(menuItems).set({ isActive: false }).where(eq(menuItems.groupId, groupId));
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
  it('turns a barista away from the group and option routes', async () => {
    const calls = [
      admin.post('/menu-groups', { name: 'Brunch', tagline: 'Late.' }, baristaToken),
      admin.patch('/menu-groups/bakery', { name: 'X', updatedAt: clock.toISOString() }, baristaToken),
      admin.post('/menu-groups/bakery/move', { direction: 'up', list: 'morning' }, baristaToken),
      admin.patch('/option-values/1', { label: 'X', updatedAt: clock.toISOString() }, baristaToken),
    ];
    for (const res of await Promise.all(calls)) expect(res.status).toBe(403);
    expect(await db.select().from(auditLog)).toHaveLength(0);
  });
});

describe('GET /api/v1/admin/menu, groups and options', () => {
  it('lists every group with its state and version, and every choice with its version', async () => {
    const all = await menu();
    expect(all.groups.map((candidate) => candidate.id)).toEqual(['espresso', 'slow', 'cold', 'bakery']);
    expect(all.groups.every((candidate) => candidate.isActive && candidate.updatedAt)).toBe(true);
    const oat = await value('milk', 'oat');
    expect(oat).toMatchObject({ label: 'Oat milk', priceDeltaCentavos: 4000 });
    expect(oat.updatedAt).toBeTruthy();
  });
});

describe('POST /api/v1/admin/menu-groups', () => {
  it('adds a group at the end of both orders, with an id made from its name', async () => {
    const before = { morning: await activeOrder('morning'), afternoon: await activeOrder('afternoon') };
    const res = await admin.post('/menu-groups', { name: 'Brunch plates', tagline: 'Served until noon.' });
    expect(res.status).toBe(201);
    expect(adminMenuGroupSchema.parse(res.body)).toMatchObject({ id: 'brunch-plates', name: 'Brunch plates', tagline: 'Served until noon.', isActive: true });

    expect(await activeOrder('morning')).toEqual([...before.morning, 'brunch-plates']);
    expect(await activeOrder('afternoon')).toEqual([...before.afternoon, 'brunch-plates']);
  });

  it('numbers an id that is taken', async () => {
    const first = await admin.post('/menu-groups', { name: 'Brunch', tagline: 'One.' });
    const second = await admin.post('/menu-groups', { name: 'brunch', tagline: 'Two.' });
    expect([first.body.id, second.body.id]).toEqual(['brunch', 'brunch-2']);
  });

  it('shows on the customer menu once it has an item, and takes items right away', async () => {
    await admin.post('/menu-groups', { name: 'Brunch', tagline: 'Late.' });
    expect((await publicMenu()).groups.map((candidate) => candidate.id)).toContain('brunch');

    const item = await admin.post('/menu-items', { groupId: 'brunch', name: 'Tapsilog', description: 'Beef tapa, garlic rice, egg.', note: null, basePriceCentavos: 21000, look: 'toast', art: 'pastry', coffeeRatio: null, icedOnly: false, options: [] });
    expect(item.status).toBe(201);
  });

  it('records who added it', async () => {
    await admin.post('/menu-groups', { name: 'Brunch', tagline: 'Late.' });
    const [entry] = await db.select().from(auditLog);
    expect(entry).toMatchObject({ staffId: bossId, entity: 'menu_group', entityId: 'brunch', action: 'create', before: null, after: { name: 'Brunch', tagline: 'Late.', isActive: true } });
  });

  it('refuses a bad group, naming the field', async () => {
    const blank = await admin.post('/menu-groups', { name: ' ', tagline: '' });
    expect(blank.status).toBe(400);
    expect(Object.keys(blank.body.error.fields).sort()).toEqual(['name', 'tagline']);
    expect((await admin.post('/menu-groups', { name: 'x'.repeat(31), tagline: 'ok' })).body.error.fields.name).toBeTruthy();
    expect((await admin.post('/menu-groups', { name: 'ok', tagline: 'x'.repeat(121) })).body.error.fields.tagline).toBeTruthy();
    expect(await db.select().from(auditLog)).toHaveLength(0);
  });
});

describe('PATCH /api/v1/admin/menu-groups/:id', () => {
  it('renames a group and changes its line, and customers see it', async () => {
    const before = await group('bakery');
    const res = await admin.patch('/menu-groups/bakery', { name: 'Pastries', tagline: 'Still warm.', updatedAt: before.updatedAt });
    expect(res.status).toBe(200);
    expect(adminMenuGroupSchema.parse(res.body)).toMatchObject({ id: 'bakery', name: 'Pastries', tagline: 'Still warm.' });
    expect((await publicMenu()).groups.find((candidate) => candidate.id === 'bakery')).toMatchObject({ name: 'Pastries' });
    expect(Date.parse(res.body.updatedAt)).toBeGreaterThan(Date.parse(before.updatedAt));
  });

  it('records only what changed', async () => {
    const before = await group('bakery');
    await admin.patch('/menu-groups/bakery', { name: 'Bakery', tagline: 'Still warm.', updatedAt: before.updatedAt });
    const [entry] = await db.select().from(auditLog);
    expect(entry).toMatchObject({ entity: 'menu_group', entityId: 'bakery', action: 'update', after: { tagline: 'Still warm.' } });
    expect(Object.keys(entry?.after as object)).toEqual(['tagline']);
  });

  it('changes nothing, and logs nothing, when the group already looks like the request', async () => {
    const before = await group('bakery');
    const res = await admin.patch('/menu-groups/bakery', { name: before.name, updatedAt: before.updatedAt });
    expect(res.body.updatedAt).toBe(before.updatedAt);
    expect(await db.select().from(auditLog)).toHaveLength(0);
  });

  it('refuses a stale edit and says what the group is now', async () => {
    const loaded = await group('bakery');
    await admin.patch('/menu-groups/bakery', { name: 'Pastries', updatedAt: loaded.updatedAt });
    const stale = await admin.patch('/menu-groups/bakery', { name: 'Bread', updatedAt: loaded.updatedAt });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('EDIT_CONFLICT');
    expect(stale.body.error.details.current).toMatchObject({ id: 'bakery', name: 'Pastries' });
  });

  it('says 404 for an unknown group and 400 for an empty edit', async () => {
    const { updatedAt } = await group('bakery');
    expect((await admin.patch('/menu-groups/nowhere', { name: 'X', updatedAt })).status).toBe(404);
    expect((await admin.patch('/menu-groups/bakery', { updatedAt })).status).toBe(400);
  });

  describe('archiving', () => {
    it('is refused while the group still has items on the menu, and says which', async () => {
      const { updatedAt } = await group('bakery');
      const res = await admin.patch('/menu-groups/bakery', { isActive: false, updatedAt });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('IN_USE');
      expect(res.body.error.details.items.map((item: { id: string }) => item.id).sort()).toEqual(['banana-loaf', 'ensaymada', 'pandesal', 'ube-pandesal']);
      expect((await group('bakery')).isActive).toBe(true);
    });

    it('works once its items are archived, and hides the group from customers', async () => {
      await archiveAllItemsIn('bakery');
      const res = await admin.patch('/menu-groups/bakery', { isActive: false, updatedAt: (await group('bakery')).updatedAt });
      expect(res.status).toBe(200);
      expect(res.body.isActive).toBe(false);
      expect((await publicMenu()).groups.map((candidate) => candidate.id)).not.toContain('bakery');
    });

    it('is logged as an archive, and a restore as a restore', async () => {
      await archiveAllItemsIn('bakery');
      const first = await admin.patch('/menu-groups/bakery', { isActive: false, updatedAt: (await group('bakery')).updatedAt });
      await admin.patch('/menu-groups/bakery', { isActive: true, updatedAt: first.body.updatedAt });
      const entries = await db.select().from(auditLog).orderBy(auditLog.id);
      expect(entries.map((entry) => [entry.action, entry.before, entry.after])).toEqual([
        ['archive', { isActive: true }, { isActive: false }],
        ['restore', { isActive: false }, { isActive: true }],
      ]);
    });

    it('is restored to the end of both orders', async () => {
      await archiveAllItemsIn('espresso');
      const first = await admin.patch('/menu-groups/espresso', { isActive: false, updatedAt: (await group('espresso')).updatedAt });
      expect(await activeOrder('morning')).toEqual(['slow', 'cold', 'bakery']);

      await admin.patch('/menu-groups/espresso', { isActive: true, updatedAt: first.body.updatedAt });
      expect(await activeOrder('morning')).toEqual(['slow', 'cold', 'bakery', 'espresso']);
      expect(await activeOrder('afternoon')).toEqual(['cold', 'slow', 'bakery', 'espresso']);
    });

    it('keeps items out of an archived group, and out of bringing an item back into one', async () => {
      await archiveAllItemsIn('bakery');
      await admin.patch('/menu-groups/bakery', { isActive: false, updatedAt: (await group('bakery')).updatedAt });

      const add = await admin.post('/menu-items', { groupId: 'bakery', name: 'Scone', description: 'Buttery.', note: null, basePriceCentavos: 9000, look: 'toast', art: 'pastry', coffeeRatio: null, icedOnly: false, options: [] });
      expect(add.status).toBe(400);
      expect(add.body.error.fields.groupId).toMatch(/archived/);

      const pandesal = (await menu()).items.find((item) => item.id === 'pandesal')!;
      const restore = await admin.patch('/menu-items/pandesal', { isActive: true, updatedAt: pandesal.updatedAt });
      expect(restore.status).toBe(400);
      expect(restore.body.error.fields.groupId).toMatch(/archived/);
    });
  });
});

describe('POST /api/v1/admin/menu-groups/:id/move', () => {
  it('moves a group in the morning order only', async () => {
    const afternoon = await activeOrder('afternoon');
    const res = await admin.post('/menu-groups/cold/move', { direction: 'up', list: 'morning' });
    expect(res.status).toBe(200);
    expect(await activeOrder('morning')).toEqual(['espresso', 'cold', 'slow', 'bakery']);
    expect(await activeOrder('afternoon')).toEqual(afternoon);
    expect((res.body.groups as AdminMenuGroup[]).map((candidate) => candidate.id)).toEqual(['espresso', 'cold', 'slow', 'bakery']);
  });

  it('moves a group in the afternoon order only', async () => {
    const morning = await activeOrder('morning');
    await admin.post('/menu-groups/espresso/move', { direction: 'up', list: 'afternoon' });
    expect(await activeOrder('afternoon')).toEqual(['espresso', 'cold', 'slow', 'bakery']);
    expect(await activeOrder('morning')).toEqual(morning);
  });

  it('is what customers get, by the time of day', async () => {
    await admin.post('/menu-groups/bakery/move', { direction: 'up', list: 'morning' });
    const groups = (await publicMenu()).groups;
    expect(groups.map((candidate) => candidate.id)).toEqual(['espresso', 'slow', 'bakery', 'cold']);
  });

  it('does nothing, quietly, at either end', async () => {
    expect((await admin.post('/menu-groups/espresso/move', { direction: 'up', list: 'morning' })).status).toBe(200);
    expect((await admin.post('/menu-groups/bakery/move', { direction: 'down', list: 'morning' })).status).toBe(200);
    expect(await activeOrder('morning')).toEqual(['espresso', 'slow', 'cold', 'bakery']);
    expect(await db.select().from(auditLog)).toHaveLength(0);
  });

  it('works when archiving has left gaps and repeats in the places', async () => {
    await db.update(menuGroups).set({ morningPosition: 7 }).where(eq(menuGroups.id, 'slow'));
    await db.update(menuGroups).set({ morningPosition: 7 }).where(eq(menuGroups.id, 'cold'));
    await db.update(menuGroups).set({ morningPosition: 12 }).where(eq(menuGroups.id, 'bakery'));
    const before = await activeOrder('morning');

    await admin.post('/menu-groups/bakery/move', { direction: 'up', list: 'morning' });
    const after = await activeOrder('morning');
    expect(after.indexOf('bakery')).toBe(before.indexOf('bakery') - 1);
    expect((await menu()).groups.map((candidate) => candidate.morningPosition).sort()).toEqual([0, 1, 2, 3]);
  });

  it('does not make an open edit form stale', async () => {
    const loaded = await group('cold');
    await admin.post('/menu-groups/cold/move', { direction: 'up', list: 'morning' });
    expect((await admin.patch('/menu-groups/cold', { tagline: 'After eleven.', updatedAt: loaded.updatedAt })).status).toBe(200);
  });

  it('refuses an archived group, a bad list or direction, and an unknown group', async () => {
    await archiveAllItemsIn('bakery');
    await admin.patch('/menu-groups/bakery', { isActive: false, updatedAt: (await group('bakery')).updatedAt });
    expect((await admin.post('/menu-groups/bakery/move', { direction: 'up', list: 'morning' })).status).toBe(400);
    expect((await admin.post('/menu-groups/cold/move', { direction: 'up', list: 'evening' })).status).toBe(400);
    expect((await admin.post('/menu-groups/cold/move', { direction: 'sideways', list: 'morning' })).status).toBe(400);
    expect((await admin.post('/menu-groups/nowhere/move', { direction: 'up', list: 'morning' })).status).toBe(404);
  });

  it('records the move with the place it had and the place it has', async () => {
    await admin.post('/menu-groups/cold/move', { direction: 'up', list: 'morning' });
    const [entry] = await db.select().from(auditLog);
    expect(entry).toMatchObject({ entity: 'menu_group', entityId: 'cold', action: 'move', before: { morningPlace: 3 }, after: { morningPlace: 2 } });
  });
});

describe('PATCH /api/v1/admin/option-values/:id', () => {
  const placeLarge = (expected: number, key: string) =>
    request(app)
      .post('/api/v1/orders')
      .set('Idempotency-Key', key)
      .send({ orderType: 'take-out', name: 'Maria', phone: null, pickupAt: slot, lines: [{ itemId: 'latte', options: { size: 'large' }, quantity: 1 }], expectedTotalCentavos: expected });

  it('changes an extra price, which checkout uses straight away', async () => {
    const large = await value('size', 'large');
    const res = await admin.patch(`/option-values/${large.id}`, { priceDeltaCentavos: 5000, updatedAt: large.updatedAt });
    expect(res.status).toBe(200);
    expect(adminOptionValueSchema.parse(res.body)).toMatchObject({ code: 'large', priceDeltaCentavos: 5000 });

    expect((await publicMenu()).optionGroups.find((candidate) => candidate.id === 'size')?.values.find((candidate) => candidate.code === 'large')?.priceDeltaCentavos).toBe(5000);
    const old = await placeLarge(20000, 'option-price-order-0001');
    expect(old.status).toBe(409);
    expect(old.body.error.code).toBe('PRICE_CHANGED');
    const fresh = await placeLarge(22000, 'option-price-order-0002');
    expect(fresh.status).toBe(201);
    expect(fresh.body.totalCentavos).toBe(22000);
  });

  it('changes a label without touching its code, and past orders keep the old one', async () => {
    const placed = await placeLarge(20000, 'option-price-order-0003');
    const large = await value('size', 'large');
    const res = await admin.patch(`/option-values/${large.id}`, { label: 'Grande', updatedAt: large.updatedAt });
    expect(res.body).toMatchObject({ label: 'Grande', code: 'large' });

    const again = await request(app).get(`/api/v1/orders/${placed.body.publicId}`);
    expect(again.body.lines[0].optionLabels).toContain('Large');
  });

  it('records the choice by name, with only what changed', async () => {
    const oat = await value('milk', 'oat');
    await admin.patch(`/option-values/${oat.id}`, { label: 'Oat milk', priceDeltaCentavos: 4500, updatedAt: oat.updatedAt });
    const [entry] = await db.select().from(auditLog);
    expect(entry).toMatchObject({ staffId: bossId, entity: 'option_value', entityId: 'milk:oat', action: 'update', before: { priceDeltaCentavos: 4000 }, after: { priceDeltaCentavos: 4500 } });
  });

  it('refuses a stale edit and says what the choice is now', async () => {
    const oat = await value('milk', 'oat');
    await admin.patch(`/option-values/${oat.id}`, { priceDeltaCentavos: 4500, updatedAt: oat.updatedAt });
    const stale = await admin.patch(`/option-values/${oat.id}`, { priceDeltaCentavos: 5000, updatedAt: oat.updatedAt });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('EDIT_CONFLICT');
    expect(stale.body.error.details.current.priceDeltaCentavos).toBe(4500);
  });

  it('changes nothing, and logs nothing, when the choice already looks like the request', async () => {
    const oat = await value('milk', 'oat');
    const res = await admin.patch(`/option-values/${oat.id}`, { priceDeltaCentavos: oat.priceDeltaCentavos, updatedAt: oat.updatedAt });
    expect(res.body.updatedAt).toBe(oat.updatedAt);
    expect(await db.select().from(auditLog)).toHaveLength(0);
  });

  it('keeps the off choice of a switch free and the on choice paid', async () => {
    const off = await value('extra_shot', 'none');
    const on = await value('extra_shot', 'extra');

    const dear = await admin.patch(`/option-values/${off.id}`, { priceDeltaCentavos: 1000, updatedAt: off.updatedAt });
    expect(dear.status).toBe(400);
    expect(dear.body.error.fields.priceDeltaCentavos).toBeTruthy();

    const free = await admin.patch(`/option-values/${on.id}`, { priceDeltaCentavos: 0, updatedAt: on.updatedAt });
    expect(free.status).toBe(400);
    expect((await admin.patch(`/option-values/${on.id}`, { priceDeltaCentavos: 6000, updatedAt: on.updatedAt })).status).toBe(200);
    expect((await admin.patch(`/option-values/${off.id}`, { label: 'No extra shot', updatedAt: off.updatedAt })).status).toBe(200);
  });

  it('refuses bad values and unknown choices', async () => {
    const large = await value('size', 'large');
    const { updatedAt } = large;
    expect((await admin.patch(`/option-values/${large.id}`, { priceDeltaCentavos: -1, updatedAt })).status).toBe(400);
    expect((await admin.patch(`/option-values/${large.id}`, { priceDeltaCentavos: 100_001, updatedAt })).status).toBe(400);
    expect((await admin.patch(`/option-values/${large.id}`, { priceDeltaCentavos: 12.5, updatedAt })).status).toBe(400);
    expect((await admin.patch(`/option-values/${large.id}`, { label: '  ', updatedAt })).status).toBe(400);
    expect((await admin.patch(`/option-values/${large.id}`, { label: 'x'.repeat(31), updatedAt })).status).toBe(400);
    expect((await admin.patch(`/option-values/${large.id}`, { updatedAt })).status).toBe(400);
    expect((await admin.patch('/option-values/99999', { label: 'X', updatedAt })).status).toBe(404);
    expect((await admin.patch('/option-values/abc', { label: 'X', updatedAt })).status).toBe(404);
    expect((await db.select().from(optionValues).where(eq(optionValues.id, large.id)))[0]?.priceDeltaCentavos).toBe(3000);
  });
});
