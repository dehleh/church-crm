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

jest.mock('web-push', () => ({
  setVapidDetails: jest.fn(),
  generateVAPIDKeys: jest.fn(() => ({ publicKey: 'test-pub-key', privateKey: 'test-priv-key' })),
  sendNotification: jest.fn().mockResolvedValue({ statusCode: 201 }),
}));

const db = require('../../src/config/database');
const webpush = require('web-push');
const pushNotificationService = require('../../src/services/pushNotificationService');
const { notifyStaffRoles, FACILITY_ALERT_ROLES } = require('../../src/services/staffAlertService');
const {
  getVapidPublicKey,
  getPushStatus,
  subscribePush,
  unsubscribePush,
  sendTestPush,
} = require('../../src/controllers/notificationsController');

function mockReqRes({ body = {}, params = {}, headers = {}, user = {} } = {}) {
  const req = {
    body,
    params,
    headers,
    churchId: 'church-1',
    branchId: null,
    user: {
      id: 'user-1',
      first_name: 'Pastor',
      last_name: 'Emmanuel',
      email: 'emmanuel@tbc.ng',
      role: 'senior_pastor',
      ...user,
    },
  };
  const res = {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  };
  return { req, res };
}

describe('PWA Staff & Active Push Notification System', () => {
  afterEach(() => jest.clearAllMocks());

  describe('pushNotificationService formatting & dispatch', () => {
    it('enforces active heads-up defaults (requireInteraction, renotify, vibrate)', () => {
      const formatted = pushNotificationService.formatPushPayload({
        title: 'Urgent Budget Submitted',
        body: 'Media department raised a 2026 budget',
        url: '/budgets',
      });
      expect(formatted.requireInteraction).toBe(true);
      expect(formatted.renotify).toBe(true);
      expect(formatted.vibrate).toEqual([250, 100, 250, 100, 300]);
      expect(formatted.url).toBe('/budgets');
    });

    it('subscribes staff device to user_push_subscriptions and dispatches high-urgency push', async () => {
      db.query
        .mockResolvedValueOnce({ rows: [{ id: 'sub-1', endpoint: 'https://push.example/1' }] })
        .mockResolvedValueOnce({
          rows: [{ id: 'sub-1', endpoint: 'https://push.example/1', keys_p256dh: 'p256', keys_auth: 'auth' }],
        });

      const subRow = await pushNotificationService.subscribeUser({
        churchId: 'church-1',
        userId: 'user-1',
        subscription: { endpoint: 'https://push.example/1', keys: { p256dh: 'p256', auth: 'auth' } },
        userAgent: 'Android Chrome PWA',
      });
      expect(subRow.id).toBe('sub-1');

      const sendRes = await pushNotificationService.sendPushToUsers(['user-1'], {
        title: 'Requisition Raised',
        body: 'Choir requested equipment',
        url: '/procurement',
      });
      expect(sendRes).toEqual({ sent: 1, failed: 0 });
      expect(webpush.sendNotification).toHaveBeenCalledWith(
        { endpoint: 'https://push.example/1', keys: { p256dh: 'p256', auth: 'auth' } },
        expect.stringContaining('"requireInteraction":true'),
        expect.objectContaining({ urgency: 'high' })
      );
    });

    it('removes expired 410 subscriptions cleanly on delivery failure', async () => {
      db.query
        .mockResolvedValueOnce({
          rows: [{ id: 'sub-expired', endpoint: 'https://push.example/dead', keys_p256dh: 'p', keys_auth: 'a' }],
        })
        .mockResolvedValueOnce({ rows: [] });

      webpush.sendNotification.mockRejectedValueOnce({ statusCode: 410, message: 'Gone' });

      const res = await pushNotificationService.sendPushToUser('user-1', { title: 'Test', body: 'Body' });
      expect(res).toEqual({ sent: 0, failed: 1 });
      expect(db.query).toHaveBeenCalledWith('DELETE FROM user_push_subscriptions WHERE id = $1', ['sub-expired']);
    });
  });

  describe('staffAlertService.notifyStaffRoles', () => {
    it('inserts staff_notifications and sends active push pop-ups to matching roles', async () => {
      db.query
        .mockResolvedValueOnce({
          rows: [
            { id: 'u-admin', role: 'admin', branch_id: null },
            { id: 'u-dir', role: 'director', branch_id: null },
            { id: 'u-ba-other', role: 'branch_admin', branch_id: 'branch-2' },
          ],
        })
        .mockResolvedValueOnce({ rows: [] }) // insert u-admin
        .mockResolvedValueOnce({ rows: [] }) // insert u-dir
        .mockResolvedValueOnce({
          rows: [{ id: 'sub-admin', endpoint: 'https://push.example/admin', keys_p256dh: 'k1', keys_auth: 'a1' }],
        });

      const res = await notifyStaffRoles({
        churchId: 'church-1',
        branchId: 'branch-1',
        roles: FACILITY_ALERT_ROLES,
        type: 'facility_incident_reported',
        title: 'Facility Issue Reported',
        message: 'Broken speaker in Main Auditorium',
        entityType: 'facility_incident',
        entityId: 'inc-1',
        actionUrl: '/assets',
      });

      expect(res).toEqual({ notifiedCount: 2, pushed: 1 });
      const insertCalls = db.query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO staff_notifications'));
      expect(insertCalls).toHaveLength(2);
    });
  });

  describe('notificationsController staff push endpoints', () => {
    it('serves VAPID key, device status, subscribe, unsubscribe, and test push', async () => {
      // 1. getVapidPublicKey
      const kCall = mockReqRes();
      await getVapidPublicKey(kCall.req, kCall.res);
      expect(kCall.res.json).toHaveBeenCalledWith({
        success: true,
        data: { publicKey: expect.any(String) },
      });

      // 2. getPushStatus
      db.query.mockResolvedValueOnce({ rows: [{ count: 2 }] });
      const stCall = mockReqRes();
      await getPushStatus(stCall.req, stCall.res);
      expect(stCall.res.json).toHaveBeenCalledWith({
        success: true,
        data: { vapidConfigured: true, subscribedDevices: 2 },
      });

      // 3. subscribePush
      db.query.mockResolvedValueOnce({ rows: [{ id: 'sub-1' }] });
      const subCall = mockReqRes({
        body: { subscription: { endpoint: 'https://push.example/x', keys: { p256dh: 'k', auth: 'a' } } },
        headers: { 'user-agent': 'Mobile Safari' },
      });
      await subscribePush(subCall.req, subCall.res);
      expect(subCall.res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));

      // 4. sendTestPush
      db.query
        .mockResolvedValueOnce({ rows: [] }) // INSERT staff_notifications
        .mockResolvedValueOnce({
          rows: [{ id: 'sub-1', endpoint: 'https://push.example/x', keys_p256dh: 'k', keys_auth: 'a' }],
        });
      const testCall = mockReqRes();
      await sendTestPush(testCall.req, testCall.res);
      expect(testCall.res.json).toHaveBeenCalledWith({
        success: true,
        message: 'Active test pop-up dispatched',
        data: { sent: 1, failed: 0 },
      });

      // 5. unsubscribePush
      db.query.mockResolvedValueOnce({ rows: [] });
      const unsubCall = mockReqRes({ body: { endpoint: 'https://push.example/x' } });
      await unsubscribePush(unsubCall.req, unsubCall.res);
      expect(unsubCall.res.json).toHaveBeenCalledWith({
        success: true,
        message: 'Push alerts disabled for this device',
      });
    });
  });
});
