import { describe, expect, it } from 'vitest';
import { ApiRequestError } from '../api/client';
import { adminErrorMessage, editConflictAccount, groupEditConflict, isForbidden, itemsInTheWay, ordersAffected, valueEditConflict } from './adminErrors';

const account = { id: 2, name: 'Ana', email: 'ana@example.com', role: 'barista', isActive: true, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-28T01:00:00.000Z' };

describe('editConflictAccount', () => {
  it('returns the account as it is now', () => {
    const error = new ApiRequestError('changed', 409, 'EDIT_CONFLICT', { details: { current: account } });
    expect(editConflictAccount(error)).toEqual(account);
  });

  it('ignores other errors and malformed details', () => {
    expect(editConflictAccount(new ApiRequestError('x', 409, 'LAST_MANAGER'))).toBeNull();
    expect(editConflictAccount(new ApiRequestError('x', 409, 'EDIT_CONFLICT', { details: { current: 5 } }))).toBeNull();
    expect(editConflictAccount(new Error('x'))).toBeNull();
  });
});

describe('groupEditConflict and valueEditConflict', () => {
  const group = { id: 'bakery', name: 'Bakery', tagline: 'Warm.', morningPosition: 3, afternoonPosition: 3, isActive: true, updatedAt: '2026-11-28T01:00:00.000Z' };
  const value = { id: 6, code: 'oat', label: 'Oat milk', priceDeltaCentavos: 4000, updatedAt: '2026-11-28T01:00:00.000Z' };

  it('return the row as it is now', () => {
    expect(groupEditConflict(new ApiRequestError('x', 409, 'EDIT_CONFLICT', { details: { current: group } }))).toEqual(group);
    expect(valueEditConflict(new ApiRequestError('x', 409, 'EDIT_CONFLICT', { details: { current: value } }))).toEqual(value);
  });

  it('ignore other errors, and details of the wrong shape', () => {
    expect(groupEditConflict(new ApiRequestError('x', 409, 'IN_USE'))).toBeNull();
    expect(groupEditConflict(new ApiRequestError('x', 409, 'EDIT_CONFLICT', { details: { current: value } }))).toBeNull();
    expect(valueEditConflict(new Error('x'))).toBeNull();
  });
});

describe('itemsInTheWay', () => {
  it('names the items that stop a group being archived', () => {
    const error = new ApiRequestError('Bakery still has 2 items', 409, 'IN_USE', { details: { items: [{ id: 'pandesal', name: 'Pan de sal' }, { id: 'ensaymada', name: 'Ensaymada' }] } });
    expect(itemsInTheWay(error)).toEqual(['Pan de sal', 'Ensaymada']);
  });

  it('is empty for anything else', () => {
    expect(itemsInTheWay(new ApiRequestError('x', 409, 'EDIT_CONFLICT'))).toEqual([]);
    expect(itemsInTheWay(new ApiRequestError('x', 409, 'IN_USE', { details: 5 }))).toEqual([]);
  });
});

describe('adminErrorMessage', () => {
  it('names the field that was wrong, when the server did', () => {
    expect(adminErrorMessage(new ApiRequestError('Some details need another look.', 400, 'VALIDATION', { fields: { email: 'Email address is not valid' } }))).toBe('Email address is not valid');
  });

  it('uses the server message for a business rule', () => {
    expect(adminErrorMessage(new ApiRequestError('There must always be at least one active manager.', 409, 'LAST_MANAGER'))).toBe('There must always be at least one active manager.');
  });

  it('is plain about sessions, permission, limits and outages', () => {
    expect(adminErrorMessage(new ApiRequestError('x', 401))).toMatch(/sign in again/);
    expect(adminErrorMessage(new ApiRequestError('x', 403))).toMatch(/managers/);
    expect(adminErrorMessage(new ApiRequestError('x', 429))).toMatch(/Too many/);
    expect(adminErrorMessage(new ApiRequestError('x', 503))).toMatch(/went wrong/);
    expect(adminErrorMessage(new TypeError('Failed to fetch'))).toMatch(/Couldn't reach/);
  });
});

describe('isForbidden', () => {
  it('is true only for a 403', () => {
    expect(isForbidden(new ApiRequestError('x', 403, 'FORBIDDEN'))).toBe(true);
    expect(isForbidden(new ApiRequestError('x', 401))).toBe(false);
    expect(isForbidden(new Error('x'))).toBe(false);
  });
});

describe('ordersAffected', () => {
  it('returns the booked orders in the way', () => {
    const orders = [{ publicId: 'k'.repeat(22), number: 'A5-K7P', name: 'Maria', pickupAt: '2026-12-05T10:30:00.000Z', status: 'received' }];
    expect(ordersAffected(new ApiRequestError('x', 409, 'ORDERS_AFFECTED', { details: { orders } }))).toEqual(orders);
  });

  it('ignores other errors and malformed details', () => {
    expect(ordersAffected(new ApiRequestError('x', 409, 'IN_USE'))).toBeNull();
    expect(ordersAffected(new ApiRequestError('x', 409, 'ORDERS_AFFECTED', { details: 3 }))).toBeNull();
    expect(ordersAffected(new Error('x'))).toBeNull();
  });
});
