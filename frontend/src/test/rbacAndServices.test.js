import { describe, it, expect, vi } from 'vitest';
import { hasRole, ADMIN_ROLES, getRoleTitle } from '../utils/rbac';

vi.mock('axios', () => {
  const instance = {
    interceptors: {
      request: { use: vi.fn() },
      response: { use: vi.fn() },
    },
    get: vi.fn(),
    post: vi.fn().mockResolvedValue({ data: { success: true } }),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  };
  return {
    default: {
      create: vi.fn(() => instance),
      post: vi.fn().mockResolvedValue({ data: { success: true } }),
    },
  };
});

import axios from 'axios';
import { licenseAPI, notificationsAPI, eventsAPI, financeAPI } from '../api/services';
import { API_BASE } from '../api/client';

describe('RBAC alignment', () => {
  it('excludes branch_pastor and pastor from compound ADMIN_ROLES', () => {
    expect(ADMIN_ROLES).toContain('senior_pastor');
    expect(ADMIN_ROLES).toContain('admin');
    expect(ADMIN_ROLES).not.toContain('pastor');
    expect(ADMIN_ROLES).not.toContain('branch_pastor');
  });

  it('blocks pastor and branch_pastor from admin-only routes', () => {
    expect(hasRole({ role: 'pastor' }, ['admin'])).toBe(false);
    expect(hasRole({ role: 'branch_pastor' }, ['admin'])).toBe(false);
    expect(hasRole({ role: 'branch_pastor' }, ['admin', 'global_pastor'])).toBe(false);
    expect(hasRole({ role: 'pastor' }, ['admin', 'global_pastor'])).toBe(true);
  });

  it('allows branch_admin on hod operational modules but blocks admin-only modules', () => {
    expect(hasRole({ role: 'branch_admin' }, ['admin', 'pastor', 'director', 'hod'])).toBe(true);
    expect(hasRole({ role: 'branch_admin' }, ['admin', 'global_pastor'])).toBe(false);
  });

  it('grants financial_team, finance, and accountant exclusive Financial Team access', () => {
    expect(getRoleTitle('finance')).toBe('Financial Team');
    expect(getRoleTitle('financial_team')).toBe('Financial Team');
    expect(hasRole({ role: 'financial_team' }, ['admin', 'pastor', 'finance'])).toBe(true);
    expect(hasRole({ role: 'accountant' }, ['admin', 'pastor', 'finance'])).toBe(true);
    expect(hasRole({ role: 'financial_team' }, ['admin'])).toBe(false);
    expect(hasRole({ role: 'hod' }, ['admin', 'pastor', 'finance'])).toBe(false);
  });
});

describe('notificationsAPI endpoints', () => {
  it('exposes list, markRead, and markAllRead helpers', () => {
    expect(typeof notificationsAPI.list).toBe('function');
    expect(typeof notificationsAPI.markRead).toBe('function');
    expect(typeof notificationsAPI.markAllRead).toBe('function');
    expect(typeof eventsAPI.ensureWeeklyServices).toBe('function');
    expect(typeof financeAPI.recordServiceCollection).toBe('function');
  });
});

describe('licenseAPI endpoint resolution', () => {
  it('posts license request via API_BASE instead of hardcoded relative /api path', async () => {
    await licenseAPI.submitRequest({ churchName: 'Grace Chapel', plan: 'growth' });
    expect(axios.post).toHaveBeenCalledWith(`${API_BASE}/license/request`, {
      churchName: 'Grace Chapel',
      plan: 'growth',
    });
  });
});
