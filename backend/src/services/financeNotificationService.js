const { query } = require('../config/database');
const { v4: uuidv4 } = require('uuid');
const logger = require('../config/logger');
const { sendEmail } = require('./emailService');
const pushNotificationService = require('./pushNotificationService');

const FINANCIAL_TEAM_ROLES = ['finance', 'financial_team', 'accountant'];
const PASTORATE_ROLES = ['senior_pastor', 'head_pastor', 'pastor', 'branch_pastor'];
const NOTIFY_ROLES = [...FINANCIAL_TEAM_ROLES, ...PASTORATE_ROLES];

/**
 * Notify all active Financial Team members and the Pastorate whenever a team
 * raises a Budget, Requisition, or Purchase Order / Purchase Request.
 * Persists an in-app notification per recipient and sends email alerts asynchronously.
 */
async function notifyFinancialTeamAndPastorate({
  churchId,
  branchId = null,
  type,
  title,
  message,
  entityType,
  entityId,
  actionUrl = '/procurement',
  raisedByName = 'A church team',
  departmentName = null,
  amount = null,
}) {
  if (!churchId) return { notifiedCount: 0 };

  try {
    const [recipientsRes, churchRes] = await Promise.all([
      query(
        `SELECT id, first_name, last_name, email, role, branch_id
         FROM users
         WHERE church_id = $1
           AND is_active = true
           AND role = ANY($2::text[])`,
        [churchId, NOTIFY_ROLES]
      ),
      query(
        `SELECT name, currency, settings FROM churches WHERE id = $1`,
        [churchId]
      ),
    ]);

    const church = churchRes.rows[0] || {};
    const churchCurrency = church.currency || 'NGN';
    const messagingSettings = church.settings?.messaging || {};
    const appBase = (process.env.APP_URL || 'https://cos.themobilemissionary.org').replace(/\/+$/, '');
    const fullLink = `${appBase}${actionUrl}`;

    // Scope branch_pastor strictly to matching branch when branchId is provided;
    // Financial Team & church-wide Pastorate receive all financial alerts.
    const recipients = recipientsRes.rows.filter((u) => {
      if (u.role === 'branch_pastor' && branchId && u.branch_id && u.branch_id !== branchId) {
        return false;
      }
      return true;
    });

    if (recipients.length === 0) {
      return { notifiedCount: 0 };
    }

    // 1. Insert in-app notifications (non-fatal if table doesn't exist yet in partial test mocks)
    for (const r of recipients) {
      try {
        await query(
          `INSERT INTO staff_notifications
             (id, church_id, user_id, type, title, message, entity_type, entity_id, action_url)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [uuidv4(), churchId, r.id, type, title, message, entityType || null, entityId || null, actionUrl]
        );
      } catch (insertErr) {
        logger.warn('Failed to persist in-app staff notification', { error: insertErr.message, userId: r.id });
      }
    }

    const formattedAmount = amount !== null && amount !== undefined
      ? `${churchCurrency} ${Number(amount).toLocaleString()}`
      : null;

    // 2. Dispatch active Web Push pop-ups to Financial Team & Pastorate devices
    pushNotificationService.sendPushToUsers(
      recipients.map((r) => r.id),
      {
        title,
        body: `${message}${formattedAmount ? ` (${formattedAmount})` : ''}`,
        url: actionUrl,
        tag: `${type || 'finance-alert'}-${entityId || Date.now()}`,
        requireInteraction: true,
        category: type,
      }
    ).catch((err) => logger.warn('Financial notification web push notice', { error: err.message }));

    // 3. Dispatch email alerts asynchronously
    Promise.allSettled(
      recipients
        .filter((r) => Boolean(r.email))
        .map((r) =>
          sendEmail({
            to: r.email,
            subject: `[${church.name || 'ChurchOS'} Finance Alert] ${title}`,
            html: `
              <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #e5e7eb; border-radius: 12px; background: #ffffff;">
                <div style="margin-bottom: 16px;">
                  <span style="font-size: 18px; font-weight: bold; color: #4338ca;">⛪ ${church.name || 'ChurchOS'}</span>
                  <span style="float: right; background: #ecfdf5; color: #047857; font-size: 11px; font-weight: bold; padding: 4px 10px; border-radius: 99px; border: 1px solid #a7f3d0;">
                    FINANCIAL TEAM & PASTORATE ALERT
                  </span>
                </div>
                <h2 style="color: #111827; margin-top: 0; font-size: 18px;">${title}</h2>
                <p style="color: #374151; font-size: 14px; line-height: 1.5;">
                  Hello ${r.first_name || 'Leader'},
                </p>
                <p style="color: #374151; font-size: 14px; line-height: 1.5;">${message}</p>
                <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px; margin: 18px 0; font-size: 13px; line-height: 1.6;">
                  <p style="margin: 0 0 4px 0;"><strong>Raised By:</strong> ${raisedByName}</p>
                  ${departmentName ? `<p style="margin: 0 0 4px 0;"><strong>Department / Unit:</strong> ${departmentName}</p>` : ''}
                  ${formattedAmount ? `<p style="margin: 0;"><strong>Amount:</strong> ${formattedAmount}</p>` : ''}
                </div>
                <div style="text-align: center; margin: 24px 0;">
                  <a href="${fullLink}" style="background: #4338ca; color: #ffffff; padding: 11px 24px; border-radius: 8px; text-decoration: none; font-weight: bold; display: inline-block; font-size: 14px;">
                    Review & Take Action →
                  </a>
                </div>
                <p style="font-size: 11px; color: #6b7280; border-top: 1px solid #e5e7eb; padding-top: 10px;">
                  You are receiving this notification because you belong to the church Financial Team or Pastorate.
                </p>
              </div>
            `,
          }, messagingSettings)
        )
    ).catch((err) => logger.warn('Financial notification email batch notice', { error: err.message }));

    return { notifiedCount: recipients.length };
  } catch (err) {
    logger.warn('notifyFinancialTeamAndPastorate error', { error: err.message, churchId, type });
    return { notifiedCount: 0 };
  }
}

module.exports = {
  FINANCIAL_TEAM_ROLES,
  PASTORATE_ROLES,
  NOTIFY_ROLES,
  notifyFinancialTeamAndPastorate,
};
