const { query } = require('../config/database');
const logger = require('../config/logger');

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

module.exports = {
  getMyNotifications,
  markNotificationRead,
  markAllNotificationsRead,
};
