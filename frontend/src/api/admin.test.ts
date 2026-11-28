import { afterEach, describe, expect, it, vi } from 'vitest';
import { auditPath, changeMyPassword, createAdminStaff, fetchAudit, fetchToday, resetAdminStaffPassword, updateAdminStaff } from './admin';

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
    const fetchMock = stub(json({ date: '2026-11-28', acceptingOrders: true, orders: 3, open: 1, revenueCentavos: 51000, unpaidCollected: 0, soldOut: [] }));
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

  it('changes my own password', async () => {
    const fetchMock = stub(json({ ok: true }));
    await changeMyPassword('tok', 'old password', 'new password!');
    const [url, init] = lastCall(fetchMock);
    expect(url).toMatch(/\/api\/v1\/staff\/me\/password$/);
    expect(JSON.parse(String(init.body))).toEqual({ currentPassword: 'old password', newPassword: 'new password!' });
  });
});
