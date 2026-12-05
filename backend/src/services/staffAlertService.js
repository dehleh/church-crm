const { query } = require('../config/database');
const { v4: uuidv4 } = require('uuid');
const logger = require('../config/logger');
const pushNotificationService = require('./pushNotificationService');

const LEADERSHIP_ROLES = [
  'admin',
  'church_admin',
  'senior_pastor',
  'head_pastor',
  'pastor',
  'branch_pastor',
];

const FACILITY_ALERT_ROLES = [
  ...LEADERSHIP_ROLES,
  'director',
  'branch_admin',
];

/**
 * Persist in-app active notifications AND dispatch immediate Web Push pop-ups
 * to matching staff roles in a church.
 */
async function notifyStaffRoles({
  churchId,
  branchId = null,
  roles = LEADERSHIP_ROLES,
  type,
  title,
  message,
  entityType = null,
  entityId = null,
  actionUrl = '/dashboard',
  tag = null,
}) {
  if (!churchId || !title || !message) return { notifiedCount: 0, pushed: 0 };

  try {
    const res = await query(
      `SELECT id, role, branch_id
       FROM users
       WHERE church_id = $1
         AND is_active = true
         AND role = ANY($2::text[])`,
      [churchId, roles]
    );

    const rows = res?.rows || [];
    const recipients = rows.filter((u) => {
      if ((u.role === 'branch_pastor' || u.role === 'branch_admin') && branchId && u.branch_id && u.branch_id !== branchId) {
        return false;
      }
      return true;
    });

    if (recipients.length === 0) return { notifiedCount: 0, pushed: 0 };

    for (const r of recipients) {
      try {
        await query(
          `INSERT INTO staff_notifications
             (id, church_id, user_id, type, title, message, entity_type, entity_id, action_url)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [uuidv4(), churchId, r.id, type || 'general', title, message, entityType, entityId, actionUrl]
        );
      } catch (insertErr) {
        logger.warn('Failed to persist staff notification', { error: insertErr.message, userId: r.id });
      }
    }

    const pushResult = await pushNotificationService.sendPushToUsers(
      recipients.map((r) => r.id),
      {
        title,
        body: message,
        url: actionUrl,
        tag: tag || `${type || 'alert'}-${entityId || Date.now()}`,
        requireInteraction: true,
        category: type,
      }
    ).catch(() => ({ sent: 0 }));

    return { notifiedCount: recipients.length, pushed: pushResult?.sent || 0 };
  } catch (err) {
    logger.warn('notifyStaffRoles error', { error: err.message, churchId, type });
    return { notifiedCount: 0, pushed: 0 };
  }
}

module.exports = {
  LEADERSHIP_ROLES,
  FACILITY_ALERT_ROLES,
  notifyStaffRoles,
};
