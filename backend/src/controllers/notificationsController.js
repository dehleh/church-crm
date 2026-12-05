const { query } = require('../config/database');
const { v4: uuidv4 } = require('uuid');
const logger = require('../config/logger');
const pushNotificationService = require('../services/pushNotificationService');

// GET /api/notifications
const getMyNotifications = async (req, res) => {
  try {
    const [listRes, countRes] = await Promise.all([
      query(
        `SELECT id, type, title, message, entity_type, entity_id, action_url, is_read, read_at, created_at
         FROM staff_notifications
         WHERE church_id = $1 AND user_id = $2
         ORDER BY created_at DESC
         LIMIT 25`,
        [req.churchId, req.user.id]
      ),
      query(
        `SELECT COUNT(*)::int AS unread
         FROM staff_notifications
         WHERE church_id = $1 AND user_id = $2 AND is_read = false`,
        [req.churchId, req.user.id]
      ),
    ]);

    return res.json({
      success: true,
      data: listRes.rows,
      unreadCount: countRes.rows[0]?.unread || 0,
    });
  } catch (err) {
    logger.error('getMyNotifications error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error loading notifications' });
  }
};

// PATCH /api/notifications/:id/read
const markNotificationRead = async (req, res) => {
  const { id } = req.params;
  try {
    const { rows } = await query(
      `UPDATE staff_notifications
       SET is_read = true, read_at = COALESCE(read_at, NOW())
       WHERE id = $1 AND church_id = $2 AND user_id = $3
       RETURNING *`,
      [id, req.churchId, req.user.id]
    );
    if (!rows[0]) {
      return res.status(404).json({ success: false, message: 'Notification not found' });
    }
    return res.json({ success: true, data: rows[0] });
  } catch (err) {
    logger.error('markNotificationRead error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error updating notification' });
  }
};

// POST /api/notifications/read-all
const markAllNotificationsRead = async (req, res) => {
  try {
    await query(
      `UPDATE staff_notifications
       SET is_read = true, read_at = COALESCE(read_at, NOW())
       WHERE church_id = $1 AND user_id = $2 AND is_read = false`,
      [req.churchId, req.user.id]
    );
    return res.json({ success: true, message: 'All notifications marked as read' });
  } catch (err) {
    logger.error('markAllNotificationsRead error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error updating notifications' });
  }
};

// GET /api/notifications/push/vapid-key
const getVapidPublicKey = async (req, res) => {
  try {
    const publicKey = pushNotificationService.getPublicKey();
    return res.json({ success: true, data: { publicKey } });
  } catch (err) {
    logger.error('getVapidPublicKey error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Failed to retrieve VAPID key' });
  }
};

// GET /api/notifications/push/status
const getPushStatus = async (req, res) => {
  try {
    const publicKey = pushNotificationService.getPublicKey();
    const subscribedDevices = await pushNotificationService.getUserDeviceCount({
      churchId: req.churchId,
      userId: req.user.id,
    });
    return res.json({
      success: true,
      data: {
        vapidConfigured: Boolean(publicKey),
        subscribedDevices,
      },
    });
  } catch (err) {
    logger.error('getPushStatus error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Failed to load push status' });
  }
};

// POST /api/notifications/push/subscribe
const subscribePush = async (req, res) => {
  const { subscription } = req.body;
  const userAgent = req.headers['user-agent'] || '';
  if (!subscription || !subscription.endpoint || !subscription.keys) {
    return res.status(400).json({ success: false, message: 'Valid push subscription object is required' });
  }
  try {
    const sub = await pushNotificationService.subscribeUser({
      churchId: req.churchId,
      userId: req.user.id,
      subscription,
      userAgent,
    });
    return res.json({ success: true, message: 'Active pop-up alerts enabled for this device', data: sub });
  } catch (err) {
    logger.error('subscribePush staff error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Failed to subscribe device for push alerts' });
  }
};

// POST /api/notifications/push/unsubscribe
const unsubscribePush = async (req, res) => {
  const { endpoint } = req.body || {};
  try {
    await pushNotificationService.unsubscribeUser({ endpoint, userId: req.user.id });
    return res.json({ success: true, message: 'Push alerts disabled for this device' });
  } catch (err) {
    logger.error('unsubscribePush staff error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Failed to unsubscribe device' });
  }
};

// POST /api/notifications/push/test
const sendTestPush = async (req, res) => {
  try {
    const title = '🔔 ChurchOS Active Alert Test';
    const message = `Hello ${req.user?.first_name || 'Leader'}, active phone & desktop pop-ups are live on your account.`;

    // Save an in-app notification so active floating banner fires even if OS suppresses foreground focus
    await query(
      `INSERT INTO staff_notifications
         (id, church_id, user_id, type, title, message, entity_type, action_url)
       VALUES ($1, $2, $3, 'system_test', $4, $5, 'system', '/dashboard')`,
      [uuidv4(), req.churchId, req.user.id, title, message]
    ).catch(() => {});

    const pushResult = await pushNotificationService.sendPushToUser(req.user.id, {
      title,
      body: message,
      url: '/dashboard',
      tag: `staff-test-${req.user.id}`,
      requireInteraction: true,
    });

    return res.json({
      success: true,
      message: 'Active test pop-up dispatched',
      data: pushResult,
    });
  } catch (err) {
    logger.error('sendTestPush staff error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Failed to dispatch test pop-up' });
  }
};

module.exports = {
  getMyNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  getVapidPublicKey,
  getPushStatus,
  subscribePush,
  unsubscribePush,
  sendTestPush,
};
