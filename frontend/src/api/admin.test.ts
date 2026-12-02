import { afterEach, describe, expect, it, vi } from 'vitest';
import { addClosure, auditPath, changeMyPassword, fetchAdminShop, removeClosure, saveOpeningHours, clearOrderPayment, fetchSalesCsv, fetchSalesReport, fetchAdminOrders, fetchCustomer, withQuery, createAdminStaff, createMenuGroup, fetchAudit, fetchToday, moveMenuGroup, resetAdminStaffPassword, updateAdminStaff, updateMenuGroup, updateOptionValue } from './admin';

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const stub = (response: Response) => {
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};
const lastCall = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls[0] as [string, RequestInit];

const account = { id: 2, name: 'Ana', email: 'ana@example.com', role: 'barista', isActive: true, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-28T01:00:00.000Z' };

describe('admin api', () => {
  it('reads today with the bearer token', async () => {
    const fetchMock = stub(json({ date: '2026-11-28', acceptingOrders: true, orders: 3, open: 1, revenueCentavos: 51000, unpaidCollected: 0, soldOut: [], lowStock: [] }));
    await expect(fetchToday('tok')).resolves.toMatchObject({ orders: 3, revenueCentavos: 51000 });
    const [url, init] = lastCall(fetchMock);
    expect(url).toMatch(/\/api\/v1\/admin\/today$/);
    expect(init.headers).toMatchObject({ Authorization: 'Bearer tok' });
  });

  it('creates an account and returns the one-time password', async () => {
    const fetchMock = stub(json({ staff: account, password: 'Xk3mQ9wRz1TnB7vL4cYh' }, 201));
    const created = await createAdminStaff('tok', { name: 'Ana', email: 'ana@example.com', role: 'barista' });
    expect(created.password).toBe('Xk3mQ9wRz1TnB7vL4cYh');
    const [url, init] = lastCall(fetchMock);
    expect(url).toMatch(/\/api\/v1\/admin\/staff$/);
    expect(JSON.parse(String(init.body))).toEqual({ name: 'Ana', email: 'ana@example.com', role: 'barista' });
  });

  it('sends the version it loaded with an edit', async () => {
    const fetchMock = stub(json(account));
    await updateAdminStaff('tok', 2, { role: 'manager', updatedAt: account.updatedAt });
    const [url, init] = lastCall(fetchMock);
    expect(url).toMatch(/\/api\/v1\/admin\/staff\/2$/);
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ role: 'manager', updatedAt: account.updatedAt });
  });

  it('resets a password', async () => {
    const fetchMock = stub(json({ password: 'new-one-time-password' }));
    await expect(resetAdminStaffPassword('tok', 2)).resolves.toEqual({ password: 'new-one-time-password' });
    expect(lastCall(fetchMock)[0]).toMatch(/\/api\/v1\/admin\/staff\/2\/reset-password$/);
    expect(JSON.parse(lastCall(fetchMock)[1].body as string)).toEqual({});
  });

  it('sets a password the manager chose', async () => {
    const fetchMock = stub(json({ password: 'a manager picked this' }));
    await expect(resetAdminStaffPassword('tok', 2, 'a manager picked this')).resolves.toEqual({ password: 'a manager picked this' });
    expect(JSON.parse(lastCall(fetchMock)[1].body as string)).toEqual({ password: 'a manager picked this' });
  });

  it('puts only the filters that are set into the audit address', () => {
    expect(auditPath({})).toBe('/api/v1/admin/audit');
    expect(auditPath({ entity: 'staff', staffId: 3, from: '', cursor: undefined })).toBe('/api/v1/admin/audit?entity=staff&staffId=3');
  });

  it('reads an audit page', async () => {
    const fetchMock = stub(json({ entries: [], nextCursor: null }));
    await expect(fetchAudit('tok', { entity: 'staff' })).resolves.toEqual({ entries: [], nextCursor: null });
    expect(lastCall(fetchMock)[0]).toMatch(/\/api\/v1\/admin\/audit\?entity=staff$/);
  });

  const group = { id: 'brunch', name: 'Brunch', tagline: 'Late.', morningPosition: 4, afternoonPosition: 4, isActive: true, updatedAt: '2026-11-28T01:00:00.000Z' };

  it('adds, edits and moves menu groups', async () => {
    let fetchMock = stub(json(group, 201));
    await createMenuGroup('tok', { name: 'Brunch', tagline: 'Late.' });
    expect(lastCall(fetchMock)[0]).toMatch(/\/api\/v1\/admin\/menu-groups$/);

    fetchMock = stub(json(group));
    await updateMenuGroup('tok', 'brunch', { isActive: false, updatedAt: group.updatedAt });
    expect(lastCall(fetchMock)[0]).toMatch(/\/menu-groups\/brunch$/);
    expect(lastCall(fetchMock)[1].method).toBe('PATCH');

    fetchMock = stub(json({ groups: [group] }));
    await moveMenuGroup('tok', 'brunch', 'up', 'afternoon');
    expect(lastCall(fetchMock)[0]).toMatch(/\/menu-groups\/brunch\/move$/);
    expect(JSON.parse(String(lastCall(fetchMock)[1].body))).toEqual({ direction: 'up', list: 'afternoon' });
  });

  it('changes the price of a choice', async () => {
    const fetchMock = stub(json({ id: 6, code: 'oat', label: 'Oat milk', priceDeltaCentavos: 4500, updatedAt: '2026-11-28T01:00:00.000Z' }));
    await expect(updateOptionValue('tok', 6, { priceDeltaCentavos: 4500, updatedAt: '2026-11-28T01:00:00.000Z' })).resolves.toMatchObject({ priceDeltaCentavos: 4500 });
    expect(lastCall(fetchMock)[0]).toMatch(/\/api\/v1\/admin\/option-values\/6$/);
  });

  it('builds addresses with only the filters that are set', () => {
    expect(withQuery('/x', {})).toBe('/x');
    expect(withQuery('/x', { a: '1', b: '', c: undefined, d: 'two words' })).toBe('/x?a=1&d=two+words');
  });

  it('asks for orders with filters and a cursor', async () => {
    const fetchMock = stub(json({ orders: [], nextCursor: null }));
    await fetchAdminOrders('tok', { from: '2026-11-01', status: 'collected', q: 'Maria S', cursor: 'abc' });
    expect(lastCall(fetchMock)[0]).toMatch(/\/api\/v1\/admin\/orders\?from=2026-11-01&status=collected&q=Maria\+S&cursor=abc$/);
  });

  it('looks up a phone number', async () => {
    const fetchMock = stub(json({ phone: '09171234567', orders: [], count: 0, totalCentavos: 0 }));
    await expect(fetchCustomer('tok', '0917 123 4567')).resolves.toMatchObject({ count: 0 });
    expect(lastCall(fetchMock)[0]).toContain('/api/v1/admin/customers?phone=0917+123+4567');
  });

  it('clears a payment with DELETE', async () => {
    const order = { publicId: 'k'.repeat(22), number: 'A5-K7P', status: 'collected', cancelReason: null, orderType: 'take-out', name: 'Maria', pickupAt: '2026-11-28T01:15:00.000Z', placedAt: '2026-11-28T00:50:00.000Z', totalCentavos: 17000, paid: false, lines: [], events: [], businessDate: '2026-11-28', phone: null, paymentMethod: null, paidAt: null, updatedAt: '2026-11-28T01:00:00.000Z' };
    const fetchMock = stub(json(order));
    await expect(clearOrderPayment('tok', order.publicId)).resolves.toMatchObject({ paymentMethod: null });
    expect(lastCall(fetchMock)[1].method).toBe('DELETE');
    expect(lastCall(fetchMock)[0]).toMatch(/\/orders\/k+\/payment$/);
  });

  it('asks for a sales report, and for a CSV as text', async () => {
    let fetchMock = stub(json({ from: '2026-11-01', to: '2026-11-02', orders: 0, revenueCentavos: 0, unpaidCollected: [], cancelled: [], byPayment: [], byItem: [], byHour: [], byDay: [] }));
    await expect(fetchSalesReport('tok', { from: '2026-11-01', to: '2026-11-02' })).resolves.toMatchObject({ orders: 0 });
    expect(lastCall(fetchMock)[0]).toContain('/api/v1/admin/reports/sales?from=2026-11-01&to=2026-11-02');

    fetchMock = vi.fn().mockResolvedValue(new Response('Item,Quantity\r\nLatte,3\r\n', { status: 200, headers: { 'Content-Type': 'text/csv' } }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchSalesCsv('tok', { from: '2026-11-01', to: '2026-11-02', kind: 'items' })).resolves.toBe('Item,Quantity\r\nLatte,3\r\n');
    expect(lastCall(fetchMock)[0]).toContain('/reports/sales.csv?from=2026-11-01&to=2026-11-02&kind=items');
    expect(lastCall(fetchMock)[1].headers).toMatchObject({ Authorization: 'Bearer tok' });
  });

  it('reports why a CSV was refused', async () => {
    stub(json({ error: { code: 'VALIDATION', message: 'Some details need another look.', fields: { to: 'Pick at most 31 days at a time' } } }, 400));
    await expect(fetchSalesCsv('tok', { from: '2026-01-01', to: '2026-11-02', kind: 'orders' })).rejects.toMatchObject({ status: 400, fields: { to: 'Pick at most 31 days at a time' } });
  });

  const shopBody = { name: 'Kapé', address: 'Naga', timezone: 'Asia/Manila', orderPrefix: 'A5-', slotMinutes: 15, minLeadMinutes: 10, acceptingOrders: true, openingHours: [{ weekday: 0, opensAt: '05:00', closesAt: '21:00', isClosed: false }], closures: [], updatedAt: '2026-11-28T01:00:00.000Z' };

  it('reads and saves the hours, and adds and removes closures', async () => {
    let fetchMock = stub(json(shopBody));
    await expect(fetchAdminShop('tok')).resolves.toMatchObject({ slotMinutes: 15 });
    expect(lastCall(fetchMock)[0]).toMatch(/\/api\/v1\/admin\/shop$/);

    fetchMock = stub(json(shopBody));
    await saveOpeningHours('tok', { hours: shopBody.openingHours, updatedAt: shopBody.updatedAt, confirm: true });
    expect(lastCall(fetchMock)[1].method).toBe('PUT');
    expect(lastCall(fetchMock)[0]).toMatch(/\/admin\/opening-hours$/);
    expect(JSON.parse(String(lastCall(fetchMock)[1].body))).toMatchObject({ confirm: true });

    fetchMock = stub(json(shopBody, 201));
    await addClosure('tok', { date: '2026-12-25', reason: 'Christmas Day' });
    expect(lastCall(fetchMock)[0]).toMatch(/\/admin\/closures$/);

    fetchMock = stub(json(shopBody));
    await removeClosure('tok', '2026-12-25');
    expect(lastCall(fetchMock)[1].method).toBe('DELETE');
    expect(lastCall(fetchMock)[0]).toMatch(/\/admin\/closures\/2026-12-25$/);
  });

  it('changes my own password', async () => {
    const fetchMock = stub(json({ ok: true }));
    await changeMyPassword('tok', 'old password', 'new password!');
    const [url, init] = lastCall(fetchMock);
    expect(url).toMatch(/\/api\/v1\/staff\/me\/password$/);
    expect(JSON.parse(String(init.body))).toEqual({ currentPassword: 'old password', newPassword: 'new password!' });
  });
});
