import { adminMenuItemSchema, adminMenuResponseSchema, menuResponseSchema, type AdminMenuItem } from '@kape/contract';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { auditLog, menuItemOptionGroups, menuItems, optionValues } from '../src/db/schema.js';
import { instantAt } from '../src/domain/zonedTime.js';
import { seedDatabase } from '../src/seed/seedDatabase.js';
import { createStaff } from '../src/staff/createStaff.js';
import { connectTestDatabase, emptyAllTables } from './testDatabase.js';

const { db, pool } = connectTestDatabase();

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
  post: (path: string, body: object = {}, token = bossToken) => as(token, request(app).post(`/api/v1/admin${path}`).send(body)),
  patch: (path: string, body: object, token = bossToken) => as(token, request(app).patch(`/api/v1/admin${path}`).send(body)),
};

async function menu() {
  return adminMenuResponseSchema.parse((await admin.get('/menu')).body);
}
async function item(id: string): Promise<AdminMenuItem> {
  const found = (await menu()).items.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`No item ${id}`);
  return found;
}
const publicMenu = async () => menuResponseSchema.parse((await request(app).get('/api/v1/menu')).body);
const activeOrder = async (groupId: string) =>
  (await menu()).items
    .filter((candidate) => candidate.groupId === groupId && candidate.isActive)
    .map((candidate) => candidate.id);

const size = { optionGroupId: 'size', defaultValueId: 0 };
async function valueId(group: string, code: string): Promise<number> {
  const found = (await db.select().from(optionValues)).find((value) => value.groupId === group && value.code === code);
  if (!found) throw new Error(`No ${group} value ${code}`);
  return found.id;
}

async function newItemBody(overrides: Record<string, unknown> = {}) {
  return {
    groupId: 'espresso',
    name: 'Cortado',
    description: 'Equal parts espresso and warm milk.',
    note: null,
    basePriceCentavos: 15000,
    look: 'honey',
    art: 'small-cup',
    coffeeRatio: 0.5,
    icedOnly: false,
    options: [{ optionGroupId: 'size', defaultValueId: await valueId('size', 'regular') }],
    ...overrides,
  };
}

beforeEach(async () => {
  await emptyAllTables(pool);
  await seedDatabase(db);
  bossId = (await createStaff(db, { name: 'Boss', email: 'boss@example.com', password: PASSWORD, role: 'manager' })).id;
  await createStaff(db, { name: 'Ana', email: 'ana@example.com', password: PASSWORD, role: 'barista' });
  bossToken = await login('boss@example.com');
  baristaToken = await login('ana@example.com');
  size.defaultValueId = await valueId('size', 'regular');
});
afterAll(() => pool.end());

describe('menu admin access', () => {
  it('turns a barista away from every menu route', async () => {
    const calls = [
      admin.get('/menu', baristaToken),
      admin.post('/menu-items', await newItemBody(), baristaToken),
      admin.patch('/menu-items/latte', { name: 'X', updatedAt: clock.toISOString() }, baristaToken),
      admin.post('/menu-items/latte/move', { direction: 'up' }, baristaToken),
    ];
    for (const res of await Promise.all(calls)) expect(res.status).toBe(403);
    expect(await db.select().from(auditLog)).toHaveLength(0);
  });
});

describe('GET /api/v1/admin/menu', () => {
  it('returns every item, archived ones too, each with its colour set and a version', async () => {
    await db.update(menuItems).set({ isActive: false }).where(eq(menuItems.id, 'pandesal'));
    const all = await menu();

    expect(all.items).toHaveLength(18);
    expect(all.items.find((candidate) => candidate.id === 'pandesal')).toMatchObject({ isActive: false });
    expect(all.items.find((candidate) => candidate.id === 'latte')).toMatchObject({ look: 'honey', basePriceCentavos: 17000, art: 'cup', isActive: true });
    expect(all.items.every((candidate) => candidate.look !== null)).toBe(true);
    expect(all.groups.map((group) => group.id).sort()).toEqual(['bakery', 'cold', 'espresso', 'slow']);
    expect(all.optionGroups.map((group) => group.id)).toEqual(['size', 'temperature', 'milk', 'extra_shot']);
  });

  it('lists a group\'s active items in order, and archived ones after them', async () => {
    await db.update(menuItems).set({ isActive: false }).where(eq(menuItems.id, 'alas-singko'));
    const espresso = (await menu()).items.filter((candidate) => candidate.groupId === 'espresso');
    expect(espresso.map((candidate) => candidate.id)).toEqual(['americano', 'flat-white', 'latte', 'spanish-latte', 'tablea-mocha', 'alas-singko']);
  });

  it('keeps archived items out of the customer menu', async () => {
    await db.update(menuItems).set({ isActive: false }).where(eq(menuItems.id, 'latte'));
    expect((await publicMenu()).items.some((candidate) => candidate.id === 'latte')).toBe(false);
  });
});

describe('POST /api/v1/admin/menu-items', () => {
  it('adds an item at the end of its group, with an id made from its name', async () => {
    const before = await activeOrder('espresso');
    const res = await admin.post('/menu-items', await newItemBody());
    expect(res.status).toBe(201);
    const created = adminMenuItemSchema.parse(res.body);

    expect(created).toMatchObject({ id: 'cortado', name: 'Cortado', groupId: 'espresso', basePriceCentavos: 15000, look: 'honey', tone: '#dba785', stageBackground: '#dca845', stageInk: '#2b1400', isActive: true, isSoldOut: false });
    expect(await activeOrder('espresso')).toEqual([...before, 'cortado']);
    expect(created.options).toEqual([{ optionGroupId: 'size', defaultValueId: size.defaultValueId }]);
  });

  it('shows up on the customer menu straight away, with its colours and options', async () => {
    await admin.post('/menu-items', await newItemBody());
    const live = (await publicMenu()).items.find((candidate) => candidate.id === 'cortado');
    expect(live).toMatchObject({ name: 'Cortado', basePriceCentavos: 15000, art: 'small-cup', coffeeRatio: 0.5, stageBackground: '#dca845' });
    expect(live?.options).toEqual([{ optionGroupId: 'size', defaultValueId: size.defaultValueId }]);
  });

  it('can be ordered by a customer', async () => {
    await admin.post('/menu-items', await newItemBody());
    const order = await request(app)
      .post('/api/v1/orders')
      .set('Idempotency-Key', 'menu-admin-order-0001')
      .send({ orderType: 'take-out', name: 'Maria', phone: null, pickupAt: instantAt('2026-11-28', 9 * 60 + 15, 'Asia/Manila').toISOString(), lines: [{ itemId: 'cortado', options: { size: 'large' }, quantity: 1 }], expectedTotalCentavos: 18000 });
    expect(order.status).toBe(201);
    expect(order.body.totalCentavos).toBe(18000);
  });

  it('makes ids from names: accents dropped, a clash gets a number', async () => {
    const first = await admin.post('/menu-items', await newItemBody({ name: 'Kapé Special!' }));
    const second = await admin.post('/menu-items', await newItemBody({ name: 'Kapé Special!' }));
    const third = await admin.post('/menu-items', await newItemBody({ name: 'kape special' }));
    expect([first.body.id, second.body.id, third.body.id]).toEqual(['kape-special', 'kape-special-2', 'kape-special-3']);
  });

  it('keeps the id when the item is renamed later', async () => {
    const created = adminMenuItemSchema.parse((await admin.post('/menu-items', await newItemBody())).body);
    const renamed = await admin.patch('/menu-items/cortado', { name: 'Gibraltar', updatedAt: created.updatedAt });
    expect(renamed.body).toMatchObject({ id: 'cortado', name: 'Gibraltar' });
  });

  it('tidies the text: trims it, and turns an empty note into none', async () => {
    const res = await admin.post('/menu-items', await newItemBody({ name: '  Cortado  ', description: '  Short and strong.  ', note: '   ' }));
    expect(res.body).toMatchObject({ name: 'Cortado', description: 'Short and strong.', note: null });
  });

  it('allows an item with no options, like the bakery has', async () => {
    const res = await admin.post('/menu-items', await newItemBody({ groupId: 'bakery', art: 'pastry', coffeeRatio: null, options: [] }));
    expect(res.status).toBe(201);
    expect(res.body.options).toEqual([]);
  });

  it('records who added it, with what', async () => {
    await admin.post('/menu-items', await newItemBody());
    const [entry] = await db.select().from(auditLog);
    expect(entry).toMatchObject({ staffId: bossId, entity: 'menu_item', entityId: 'cortado', action: 'create', before: null });
    expect(entry?.after).toMatchObject({ name: 'Cortado', basePriceCentavos: 15000, look: 'honey', groupId: 'espresso' });
  });

  describe('refuses a bad item, naming the field', () => {
    const cases: [string, Record<string, unknown>, string][] = [
      ['no name', { name: '   ' }, 'name'],
      ['a name over 40 characters', { name: 'x'.repeat(41) }, 'name'],
      ['no description', { description: '' }, 'description'],
      ['a description over 200 characters', { description: 'x'.repeat(201) }, 'description'],
      ['a note over 80 characters', { note: 'x'.repeat(81) }, 'note'],
      ['a negative price', { basePriceCentavos: -1 }, 'basePriceCentavos'],
      ['a price over ₱10,000', { basePriceCentavos: 1_000_001 }, 'basePriceCentavos'],
      ['a price with centavos left over', { basePriceCentavos: 150.5 }, 'basePriceCentavos'],
      ['a price that is text', { basePriceCentavos: '150' }, 'basePriceCentavos'],
      ['a colour set that is not on offer', { look: 'neon' }, 'look'],
      ['a drawing that does not exist', { art: 'spaceship' }, 'art'],
      ['a coffee level over 1', { coffeeRatio: 1.5 }, 'coffeeRatio'],
      ['an unknown menu group', { groupId: 'brunch' }, 'groupId'],
      ['the same option twice', { options: [{ optionGroupId: 'size', defaultValueId: 1 }, { optionGroupId: 'size', defaultValueId: 2 }] }, 'options'],
      ['an option that does not exist', { options: [{ optionGroupId: 'syrup', defaultValueId: 1 }] }, 'options'],
    ];
    for (const [label, overrides, field] of cases) {
      it(label, async () => {
        const res = await admin.post('/menu-items', await newItemBody(overrides));
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION');
        expect(Object.keys(res.body.error.fields)).toContain(field);
        expect(await db.select().from(menuItems).where(eq(menuItems.id, 'cortado'))).toHaveLength(0);
      });
    }

    it('a starting choice that belongs to a different option', async () => {
      const milk = await valueId('milk', 'oat');
      const res = await admin.post('/menu-items', await newItemBody({ options: [{ optionGroupId: 'size', defaultValueId: milk }] }));
      expect(res.status).toBe(400);
      expect(res.body.error.fields.options).toBeTruthy();
      expect(await db.select().from(auditLog)).toHaveLength(0);
    });
  });
});

describe('PATCH /api/v1/admin/menu-items/:id', () => {
  it('changes the price and moves the version on, and customers see it', async () => {
    const before = await item('latte');
    const res = await admin.patch('/menu-items/latte', { basePriceCentavos: 19000, updatedAt: before.updatedAt });
    expect(res.status).toBe(200);
    const after = adminMenuItemSchema.parse(res.body);

    expect(after.basePriceCentavos).toBe(19000);
    expect(Date.parse(after.updatedAt)).toBeGreaterThan(Date.parse(before.updatedAt));
    expect((await publicMenu()).items.find((candidate) => candidate.id === 'latte')?.basePriceCentavos).toBe(19000);
  });

  it('refuses a customer\'s stale total after a price change', async () => {
    const before = await item('latte');
    await admin.patch('/menu-items/latte', { basePriceCentavos: 19000, updatedAt: before.updatedAt });
    const order = await request(app)
      .post('/api/v1/orders')
      .set('Idempotency-Key', 'menu-admin-order-0002')
      .send({ orderType: 'take-out', name: 'Maria', phone: null, pickupAt: instantAt('2026-11-28', 9 * 60 + 15, 'Asia/Manila').toISOString(), lines: [{ itemId: 'latte', quantity: 1 }], expectedTotalCentavos: 17000 });
    expect(order.status).toBe(409);
    expect(order.body.error.code).toBe('PRICE_CHANGED');
  });

  it('leaves what a past order paid alone', async () => {
    const placed = await request(app)
      .post('/api/v1/orders')
      .set('Idempotency-Key', 'menu-admin-order-0003')
      .send({ orderType: 'take-out', name: 'Maria', phone: null, pickupAt: instantAt('2026-11-28', 9 * 60 + 15, 'Asia/Manila').toISOString(), lines: [{ itemId: 'latte', quantity: 1 }], expectedTotalCentavos: 17000 });
    const before = await item('latte');
    await admin.patch('/menu-items/latte', { basePriceCentavos: 25000, name: 'Big latte', updatedAt: before.updatedAt });

    const again = await request(app).get(`/api/v1/orders/${placed.body.publicId}`);
    expect(again.body.totalCentavos).toBe(17000);
    expect(again.body.lines[0]).toMatchObject({ itemName: 'Latte', unitPriceCentavos: 17000 });
  });

  it('changes the colour set, the drawing, the coffee level and the iced-only flag', async () => {
    const before = await item('latte');
    const res = await admin.patch('/menu-items/latte', { look: 'ube', art: 'mug', coffeeRatio: null, icedOnly: true, updatedAt: before.updatedAt });
    expect(res.body).toMatchObject({ look: 'ube', tone: '#8a4a7a', stageBackground: '#633557', stageInk: '#ffe3f5', art: 'mug', coffeeRatio: null, icedOnly: true });
  });

  it('replaces the options as a whole', async () => {
    const before = await item('latte');
    const oat = await valueId('milk', 'oat');
    const res = await admin.patch('/menu-items/latte', { options: [{ optionGroupId: 'milk', defaultValueId: oat }], updatedAt: before.updatedAt });
    expect(res.body.options).toEqual([{ optionGroupId: 'milk', defaultValueId: oat }]);
    expect(await db.select().from(menuItemOptionGroups).where(eq(menuItemOptionGroups.menuItemId, 'latte'))).toHaveLength(1);

    const cleared = await admin.patch('/menu-items/latte', { options: [], updatedAt: res.body.updatedAt });
    expect(cleared.body.options).toEqual([]);
  });

  it('clears a note by sending null', async () => {
    const before = await item('banana-loaf');
    const withNote = await admin.patch('/menu-items/banana-loaf', { note: 'Contains walnuts.', updatedAt: before.updatedAt });
    expect(withNote.body.note).toBe('Contains walnuts.');
    const without = await admin.patch('/menu-items/banana-loaf', { note: null, updatedAt: withNote.body.updatedAt });
    expect(without.body.note).toBeNull();
  });

  it('records only what changed, as before and after', async () => {
    const before = await item('latte');
    await admin.patch('/menu-items/latte', { name: 'Latte', basePriceCentavos: 19000, look: 'ube', updatedAt: before.updatedAt });
    const [entry] = await db.select().from(auditLog);
    expect(entry).toMatchObject({ staffId: bossId, entity: 'menu_item', entityId: 'latte', action: 'update', before: { basePriceCentavos: 17000, look: 'honey' }, after: { basePriceCentavos: 19000, look: 'ube' } });
  });

  it('changes nothing, and logs nothing, when the item already looks like the request', async () => {
    const before = await item('latte');
    const res = await admin.patch('/menu-items/latte', { name: before.name, basePriceCentavos: before.basePriceCentavos, options: before.options.map((option) => ({ optionGroupId: option.optionGroupId, defaultValueId: option.defaultValueId! })).reverse(), updatedAt: before.updatedAt });
    expect(res.status).toBe(200);
    expect(res.body.updatedAt).toBe(before.updatedAt);
    expect(await db.select().from(auditLog)).toHaveLength(0);
  });

  it('refuses an edit made on a stale version, and says what the item is now', async () => {
    const loaded = await item('latte');
    expect((await admin.patch('/menu-items/latte', { name: 'Latte A', updatedAt: loaded.updatedAt })).status).toBe(200);

    const stale = await admin.patch('/menu-items/latte', { name: 'Latte B', updatedAt: loaded.updatedAt });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('EDIT_CONFLICT');
    expect(stale.body.error.details.current).toMatchObject({ id: 'latte', name: 'Latte A' });
    expect((await item('latte')).name).toBe('Latte A');
  });

  it('counts a barista marking it sold out as a change', async () => {
    const loaded = await item('latte');
    await as(baristaToken, request(app).patch('/api/v1/staff/menu-items/latte').send({ isSoldOut: true }));
    const stale = await admin.patch('/menu-items/latte', { basePriceCentavos: 18000, updatedAt: loaded.updatedAt });
    expect(stale.status).toBe(409);
    expect(stale.body.error.details.current.isSoldOut).toBe(true);
  });

  it('lets two edits in a row through when each uses the version it just got', async () => {
    const first = adminMenuItemSchema.parse((await admin.patch('/menu-items/latte', { name: 'One', updatedAt: (await item('latte')).updatedAt })).body);
    expect((await admin.patch('/menu-items/latte', { name: 'Two', updatedAt: first.updatedAt })).status).toBe(200);
  });

  it('moves an item to the end of another group when its group changes', async () => {
    const before = await item('latte');
    await admin.patch('/menu-items/latte', { groupId: 'bakery', updatedAt: before.updatedAt });
    expect((await activeOrder('bakery')).at(-1)).toBe('latte');
    expect(await activeOrder('espresso')).not.toContain('latte');
  });

  it('refuses a bad change and an empty one, and says 404 for an unknown item', async () => {
    const { updatedAt } = await item('latte');
    expect((await admin.patch('/menu-items/latte', { basePriceCentavos: -5, updatedAt })).status).toBe(400);
    expect((await admin.patch('/menu-items/latte', { groupId: 'brunch', updatedAt })).body.error.fields.groupId).toBeTruthy();
    expect((await admin.patch('/menu-items/latte', { updatedAt })).status).toBe(400);
    expect((await admin.patch('/menu-items/no-such-item', { name: 'X', updatedAt })).status).toBe(404);
    expect((await admin.patch('/menu-items/Not%20A%20Slug', { name: 'X', updatedAt })).status).toBe(404);
    expect((await item('latte')).name).toBe('Latte');
  });

  describe('archiving', () => {
    it('hides the item from customers and refuses orders for it', async () => {
      const { updatedAt } = await item('latte');
      const res = await admin.patch('/menu-items/latte', { isActive: false, updatedAt });
      expect(res.body.isActive).toBe(false);

      expect((await publicMenu()).items.some((candidate) => candidate.id === 'latte')).toBe(false);
      const order = await request(app)
        .post('/api/v1/orders')
        .set('Idempotency-Key', 'menu-admin-order-0004')
        .send({ orderType: 'take-out', name: 'Maria', phone: null, pickupAt: instantAt('2026-11-28', 9 * 60 + 15, 'Asia/Manila').toISOString(), lines: [{ itemId: 'latte', quantity: 1 }], expectedTotalCentavos: 17000 });
      expect(order.status).toBe(409);
      expect(order.body.error.code).toBe('ITEM_UNAVAILABLE');
    });

    it('is logged as an archive, and a restore as a restore', async () => {
      const first = await admin.patch('/menu-items/latte', { isActive: false, updatedAt: (await item('latte')).updatedAt });
      await admin.patch('/menu-items/latte', { isActive: true, updatedAt: first.body.updatedAt });
      const entries = await db.select().from(auditLog).orderBy(auditLog.id);
      expect(entries.map((entry) => [entry.action, entry.before, entry.after])).toEqual([
        ['archive', { isActive: true }, { isActive: false }],
        ['restore', { isActive: false }, { isActive: true }],
      ]);
    });

    it('restores the item to the end of its group', async () => {
      const first = await admin.patch('/menu-items/americano', { isActive: false, updatedAt: (await item('americano')).updatedAt });
      expect(await activeOrder('espresso')).toEqual(['alas-singko', 'flat-white', 'latte', 'spanish-latte', 'tablea-mocha']);

      await admin.patch('/menu-items/americano', { isActive: true, updatedAt: first.body.updatedAt });
      expect(await activeOrder('espresso')).toEqual(['alas-singko', 'flat-white', 'latte', 'spanish-latte', 'tablea-mocha', 'americano']);
      expect((await publicMenu()).items.some((candidate) => candidate.id === 'americano')).toBe(true);
    });

    it('keeps an archived item in the admin list, ordered after the active ones', async () => {
      await admin.patch('/menu-items/americano', { isActive: false, updatedAt: (await item('americano')).updatedAt });
      const espresso = (await menu()).items.filter((candidate) => candidate.groupId === 'espresso').map((candidate) => candidate.id);
      expect(espresso.at(-1)).toBe('americano');
    });
  });
});

describe('POST /api/v1/admin/menu-items/:id/move', () => {
  it('moves an item up, and says how the group looks now', async () => {
    const res = await admin.post('/menu-items/latte/move', { direction: 'up' });
    expect(res.status).toBe(200);
    expect((res.body.items as AdminMenuItem[]).map((candidate) => candidate.id)).toEqual(['alas-singko', 'americano', 'latte', 'flat-white', 'spanish-latte', 'tablea-mocha']);
    expect(await activeOrder('espresso')).toEqual(['alas-singko', 'americano', 'latte', 'flat-white', 'spanish-latte', 'tablea-mocha']);
    expect((await publicMenu()).items.filter((candidate) => candidate.groupId === 'espresso').map((candidate) => candidate.id)).toEqual(['alas-singko', 'americano', 'latte', 'flat-white', 'spanish-latte', 'tablea-mocha']);
  });

  it('moves an item down', async () => {
    await admin.post('/menu-items/alas-singko/move', { direction: 'down' });
    expect(await activeOrder('espresso')).toEqual(['americano', 'alas-singko', 'flat-white', 'latte', 'spanish-latte', 'tablea-mocha']);
  });

  it('does nothing, quietly, at either end of the group', async () => {
    expect((await admin.post('/menu-items/alas-singko/move', { direction: 'up' })).status).toBe(200);
    expect((await admin.post('/menu-items/tablea-mocha/move', { direction: 'down' })).status).toBe(200);
    expect(await activeOrder('espresso')).toEqual(['alas-singko', 'americano', 'flat-white', 'latte', 'spanish-latte', 'tablea-mocha']);
    expect(await db.select().from(auditLog)).toHaveLength(0);
  });

  it('works when archiving has left gaps and repeats in the positions', async () => {
    await db.update(menuItems).set({ position: 5 }).where(eq(menuItems.id, 'americano'));
    await db.update(menuItems).set({ position: 5 }).where(eq(menuItems.id, 'flat-white'));
    await db.update(menuItems).set({ position: 9 }).where(eq(menuItems.id, 'latte'));
    const before = await activeOrder('espresso');

    await admin.post('/menu-items/latte/move', { direction: 'up' });
    const order = await activeOrder('espresso');
    expect(order.indexOf('latte')).toBe(before.indexOf('latte') - 1);
    const positions = (await menu()).items.filter((candidate) => candidate.groupId === 'espresso' && candidate.isActive).map((candidate) => candidate.position);
    expect(positions).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('keeps to the item\'s own group', async () => {
    const bakeryBefore = await activeOrder('bakery');
    await admin.post('/menu-items/latte/move', { direction: 'up' });
    expect(await activeOrder('bakery')).toEqual(bakeryBefore);
  });

  it('does not make an open edit form stale', async () => {
    const loaded = await item('latte');
    await admin.post('/menu-items/latte/move', { direction: 'up' });
    await admin.post('/menu-items/americano/move', { direction: 'down' });
    expect((await admin.patch('/menu-items/latte', { name: 'Latte', basePriceCentavos: 18000, updatedAt: loaded.updatedAt })).status).toBe(200);
  });

  it('refuses to move an archived item, and a bad direction', async () => {
    await admin.patch('/menu-items/latte', { isActive: false, updatedAt: (await item('latte')).updatedAt });
    expect((await admin.post('/menu-items/latte/move', { direction: 'up' })).status).toBe(400);
    expect((await admin.post('/menu-items/americano/move', { direction: 'sideways' })).status).toBe(400);
    expect((await admin.post('/menu-items/no-such-item/move', { direction: 'up' })).status).toBe(404);
  });

  it('records the move, with the place it had and the place it has', async () => {
    await admin.post('/menu-items/latte/move', { direction: 'up' });
    const [entry] = await db.select().from(auditLog);
    expect(entry).toMatchObject({ staffId: bossId, entity: 'menu_item', entityId: 'latte', action: 'move', before: { place: 4 }, after: { place: 3 } });
  });
});
