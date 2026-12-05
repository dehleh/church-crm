require('../setup');

jest.mock('../../src/config/database', () => ({
  query: jest.fn(),
  getClient: jest.fn(),
  pool: { on: jest.fn() },
}));

jest.mock('../../src/config/logger', () => ({
  info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), http: jest.fn(),
  stream: { write: jest.fn() },
}));

jest.mock('../../src/services/emailService', () => ({
  sendEmail: jest.fn().mockResolvedValue({ success: true }),
}));

const db = require('../../src/config/database');
const { sendEmail } = require('../../src/services/emailService');
const {
  notifyFinancialTeamAndPastorate,
  FINANCIAL_TEAM_ROLES,
  PASTORATE_ROLES,
  NOTIFY_ROLES,
} = require('../../src/services/financeNotificationService');
const {
  getMyNotifications,
  markNotificationRead,
  markAllNotificationsRead,
} = require('../../src/controllers/notificationsController');
const { authorize } = require('../../src/middleware/auth');

function mockReqRes({ body = {}, params = {}, query = {}, user = {} } = {}) {
  const req = {
    body,
    params,
    query,
    churchId: 'church-1',
    branchId: null,
    user: {
      id: 'user-1',
      first_name: 'John',
      last_name: 'Doe',
      email: 'john@tbc.ng',
      role: 'hod',
      ...user,
    },
  };
  const res = {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  };
  return { req, res };
}

describe('Financial Team RBAC & Notification Suite', () => {
  afterEach(() => jest.clearAllMocks());

  describe('authorize middleware financial_team compatibility', () => {
    it('allows financial_team, finance, and accountant on authorize("finance") routes', () => {
      const mw = authorize('admin', 'pastor', 'finance');
      for (const role of ['finance', 'financial_team', 'accountant', 'senior_pastor', 'head_pastor', 'pastor', 'admin']) {
        const next = jest.fn();
        const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
        mw({ user: { role } }, res, next);
        expect(next).toHaveBeenCalledTimes(1);
      }
    });

    it('blocks non-financial operational roles from exclusive finance routes', () => {
      const mw = authorize('admin', 'pastor', 'finance');
      for (const role of ['hod', 'director', 'branch_admin', 'member']) {
        const next = jest.fn();
        const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
        mw({ user: { role } }, res, next);
        expect(next).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(403);
      }
    });
  });

  describe('financeNotificationService.notifyFinancialTeamAndPastorate', () => {
    it('targets Financial Team and Pastorate and scopes branch_pastor by branchId', async () => {
      db.query
        .mockResolvedValueOnce({
          rows: [
            { id: 'u-fin', first_name: 'Ada', last_name: 'Fin', email: 'ada@tbc.ng', role: 'financial_team', branch_id: null },
            { id: 'u-sp', first_name: 'Rev', last_name: 'Chief', email: 'sp@tbc.ng', role: 'senior_pastor', branch_id: null },
            { id: 'u-bp-match', first_name: 'Ps', last_name: 'B1', email: 'bp1@tbc.ng', role: 'branch_pastor', branch_id: 'branch-1' },
            { id: 'u-bp-other', first_name: 'Ps', last_name: 'B2', email: 'bp2@tbc.ng', role: 'branch_pastor', branch_id: 'branch-2' },
          ],
        })
        .mockResolvedValueOnce({
          rows: [{ name: 'The Baptising Church', currency: 'NGN', settings: {} }],
        })
        .mockResolvedValue({ rows: [] });

      const result = await notifyFinancialTeamAndPastorate({
        churchId: 'church-1',
        branchId: 'branch-1',
        type: 'requisition_raised',
        title: 'New Requisition Raised: Choir Sound',
        message: 'Choir HOD raised a requisition.',
        entityType: 'requisition',
        entityId: 'req-123',
        actionUrl: '/procurement',
        raisedByName: 'Choir HOD',
        departmentName: 'Choir',
        amount: 150000,
      });

      expect(NOTIFY_ROLES).toEqual([...FINANCIAL_TEAM_ROLES, ...PASTORATE_ROLES]);
      expect(result.notifiedCount).toBe(3);

      // Should insert 3 staff_notifications (u-fin, u-sp, u-bp-match; excluded u-bp-other)
      const insertCalls = db.query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO staff_notifications'));
      expect(insertCalls).toHaveLength(3);
      const insertedUserIds = insertCalls.map(([, params]) => params[2]);
      expect(insertedUserIds).toEqual(['u-fin', 'u-sp', 'u-bp-match']);

      await new Promise((r) => setImmediate(r));
      expect(sendEmail).toHaveBeenCalledTimes(3);
      expect(sendEmail.mock.calls.map(([c]) => c.to)).toEqual(['ada@tbc.ng', 'sp@tbc.ng', 'bp1@tbc.ng']);
    });
  });

  describe('notificationsController', () => {
    it('returns notifications and unreadCount for current user', async () => {
      db.query
        .mockResolvedValueOnce({ rows: [{ id: 'n1', title: 'New PO', is_read: false }] })
        .mockResolvedValueOnce({ rows: [{ unread: 1 }] });
      const { req, res } = mockReqRes();

      await getMyNotifications(req, res);

      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: [{ id: 'n1', title: 'New PO', is_read: false }],
        unreadCount: 1,
      });
    });

    it('marks a notification read for the authenticated user', async () => {
      db.query.mockResolvedValueOnce({ rows: [{ id: 'n1', is_read: true }] });
      const { req, res } = mockReqRes({ params: { id: 'n1' } });

      await markNotificationRead(req, res);

      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: { id: 'n1', is_read: true },
      });
    });

    it('marks all notifications read for the authenticated user', async () => {
      db.query.mockResolvedValueOnce({ rows: [] });
      const { req, res } = mockReqRes();

      await markAllNotificationsRead(req, res);

      expect(res.json).toHaveBeenCalledWith({
        success: true,
        message: 'All notifications marked as read',
      });
    });
  });

  describe('Controller notification hooks', () => {
    it('notifies Financial Team and Pastorate on budget submission, requisition creation, and purchase request creation', async () => {
      jest.resetModules();
      const mockNotify = jest.fn().mockResolvedValue({ notifiedCount: 2 });
      jest.doMock('../../src/services/financeNotificationService', () => ({
        notifyFinancialTeamAndPastorate: mockNotify,
        FINANCIAL_TEAM_ROLES: ['finance', 'financial_team', 'accountant'],
        PASTORATE_ROLES: ['senior_pastor', 'head_pastor', 'pastor', 'branch_pastor'],
        NOTIFY_ROLES: ['finance', 'financial_team', 'accountant', 'senior_pastor', 'head_pastor', 'pastor', 'branch_pastor'],
      }));

      const { submitBudget } = require('../../src/controllers/budgetController');
      const { createRequisition, createPurchaseRequest } = require('../../src/controllers/procurementController');
      const mockedDb = require('../../src/config/database');

      // 1. submitBudget
      mockedDb.query
        .mockResolvedValueOnce({
          rows: [{ id: 'b-1', name: 'Media 2026 Budget', department_id: 'dept-1', total_amount: 450000, branch_id: null }],
        })
        .mockResolvedValueOnce({ rows: [{ name: 'Media Department' }] });
      const budgetCall = mockReqRes({ params: { id: 'b-1' } });
      await submitBudget(budgetCall.req, budgetCall.res);

      // 2. createRequisition
      mockedDb.query
        .mockResolvedValueOnce({
          rows: [{ id: 'req-1', title: 'Microphones', total_amount: 120000 }],
        })
        .mockResolvedValueOnce({ rows: [{ name: 'Choir' }] });
      const reqCall = mockReqRes({
        body: { title: 'Microphones', requisitionMonth: '2026-12', departmentId: 'dept-2', totalAmount: 120000 },
      });
      await createRequisition(reqCall.req, reqCall.res);

      // 3. createPurchaseRequest
      mockedDb.query.mockResolvedValueOnce({
        rows: [{ id: 'po-1', title: 'Mixer Console', priority: 'urgent', total_amount: 800000 }],
      });
      const poCall = mockReqRes({
        body: { title: 'Mixer Console', vendorName: 'AudioPro', priority: 'urgent', totalAmount: 800000 },
      });
      await createPurchaseRequest(poCall.req, poCall.res);

      expect(mockNotify).toHaveBeenCalledTimes(3);
      expect(mockNotify.mock.calls.map(([arg]) => arg.type)).toEqual([
        'budget_submitted',
        'requisition_raised',
        'purchase_order_raised',
      ]);
    });
  });
});
