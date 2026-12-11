const { query } = require('../config/database');
const { sendEmail } = require('./emailService');
const { sendSMS, sendWhatsApp } = require('./smsService');
const sanitizeHtml = require('sanitize-html');
const logger = require('../config/logger');
const queue = require('../queue');
const { preferenceUrl, appendPreferenceFooter, normalizedEmail, getEmailRecipientPolicy, canEmailRecipient } = require('./emailPreferenceService');

const CHANNEL_LIMIT = 5;
const ERROR_LIMIT = 500;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function deliverOne(communication, recipient, settings) {
  if (communication.channel === 'email') {
    if (!recipient.email) return { skipped: true };
    const html = sanitizeHtml(communication.body, {
      allowedTags: sanitizeHtml.defaults.allowedTags.concat(['img', 'h1', 'h2']),
      allowedAttributes: { ...sanitizeHtml.defaults.allowedAttributes, img: ['src', 'alt'] },
    });
    const unsubscribeUrl = preferenceUrl(communication.church_id, recipient.email);
    const result = await sendEmail({
      to: recipient.email,
      subject: communication.title,
      html: appendPreferenceFooter(html, unsubscribeUrl),
      headers: {
        'List-Unsubscribe': `<${unsubscribeUrl}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    }, settings);
    if (result?.messageId === 'dry-run' || !result?.accepted?.length) throw new Error('Email provider did not accept the message');
    return { provider: result.provider || null };
  }
  if (communication.channel === 'sms') {
    if (!recipient.phone) return { skipped: true };
    const result = await sendSMS({ to: recipient.phone, body: `${communication.title}\n\n${communication.body}` }, settings);
    if (result?.sid === 'dry-run' || result?.failed > 0 || result?.sent !== 1) throw new Error('SMS provider did not confirm delivery');
    return { provider: result.provider || null };
  }
  if (communication.channel === 'whatsapp') {
    if (!recipient.phone) return { skipped: true };
    const result = await sendWhatsApp({
      to: recipient.phone,
      body: `*${communication.title}*\n\n${communication.body}`,
      mediaUrl: communication.image_url || null,
    }, settings);
    if (result?.sid === 'dry-run' || result?.failed > 0 || result?.sent !== 1) throw new Error('WhatsApp provider did not confirm delivery');
    return { provider: result.provider || null };
  }
  if (communication.channel === 'in_app' || communication.channel === 'push') {
    if (!recipient.id) return { skipped: true };
    const push = require('./pushNotificationService');
    await push.sendPushToMember(recipient.id, {
      title: communication.title,
      body: communication.body,
      data: { type: 'communication', communicationId: communication.id },
    });
    return { provider: 'push' };
  }
  throw new Error(`Unsupported communication channel: ${communication.channel}`);
}

async function processCommunicationJob({ id, churchId }, { updateProgress = () => {} } = {}) {
  const claim = await query(
    `UPDATE communications SET status = 'sending', updated_at = NOW()
     WHERE id = $1 AND church_id = $2 AND status = 'queued' RETURNING *`, [id, churchId]
  );
  const communication = claim.rows[0];
  if (!communication) return { skipped: true, reason: 'not-queued' };

  let heartbeat;
  try {
    heartbeat = setInterval(() => {
      query("UPDATE communications SET updated_at = NOW() WHERE id = $1 AND church_id = $2 AND status = 'sending'", [id, churchId]).catch(() => {});
    }, 30000);

    const controller = require('../controllers/communicationsController');
    const allRecipients = await controller.resolveAudience(churchId, communication.audience, communication.audience_filter || {});
    const recipients = allRecipients.filter((recipient) => {
      if (communication.channel === 'email') return Boolean(recipient.email);
      if (['sms', 'whatsapp'].includes(communication.channel)) return Boolean(recipient.phone);
      return Boolean(recipient.id);
    });
    const settingsResult = await query('SELECT settings FROM churches WHERE id = $1', [churchId]);
    const messaging = settingsResult.rows[0]?.settings?.messaging || {};

    for (const recipient of recipients) {
      if (!recipient.id) continue;
      await query(
        `INSERT INTO communication_deliveries (church_id, communication_id, recipient_id, recipient_email, status)
         VALUES ($1,$2,$3,$4,'queued') ON CONFLICT (communication_id, recipient_id) DO UPDATE
         SET recipient_email = COALESCE(EXCLUDED.recipient_email, communication_deliveries.recipient_email)`,
        [churchId, id, recipient.id, communication.channel === 'email' ? normalizedEmail(recipient.email) : null]
      );
    }

    const { rows: pending } = await query(
      `SELECT id, recipient_id, recipient_email FROM communication_deliveries
       WHERE church_id = $1 AND communication_id = $2 AND status = 'queued' ORDER BY created_at`, [churchId, id]
    );
    const recipientById = new Map(recipients.map((recipient) => [String(recipient.id), recipient]));
    const emailPolicy = communication.channel === 'email'
      ? await getEmailRecipientPolicy(churchId, recipients)
      : { subscribed: new Set(), suppressed: new Set() };
    let completed = 0;

    for (let start = 0; start < pending.length; start += CHANNEL_LIMIT) {
      const batch = pending.slice(start, start + CHANNEL_LIMIT);
      await Promise.all(batch.map(async (delivery) => {
        const recipient = recipientById.get(String(delivery.recipient_id));
        if (!recipient) {
          await query("UPDATE communication_deliveries SET status = 'skipped', updated_at = NOW() WHERE id = $1", [delivery.id]);
          return;
        }
        const email = normalizedEmail(delivery.recipient_email);
        if (communication.channel === 'email' && emailPolicy.suppressed.has(email)) {
          await query(
            `UPDATE communication_deliveries SET status = 'skipped', provider_status = 'suppressed',
             error = 'Provider suppression is active', updated_at = NOW() WHERE id = $1`, [delivery.id]
          );
          return;
        }
        if (communication.channel === 'email' && !canEmailRecipient(recipient, emailPolicy)) {
          await query(
            `UPDATE communication_deliveries SET status = 'skipped', provider_status = 'consent_required',
             error = 'Email permission has not been granted', updated_at = NOW() WHERE id = $1`, [delivery.id]
          );
          return;
        }
        await query("UPDATE communication_deliveries SET status = 'sending', updated_at = NOW() WHERE id = $1", [delivery.id]);
        try {
          const result = await deliverOne(communication, recipient, { settings: settingsResult.rows[0]?.settings || {}, messaging });
          await query(
            `UPDATE communication_deliveries SET
             status = CASE WHEN provider_status IN ('bounce','bounced','dropped','failed','complained','spamreport','suppressed') THEN 'failed' ELSE $2 END,
             provider = $3, provider_message_id = $4, provider_status = COALESCE(provider_status, 'accepted'),
             error = CASE WHEN provider_status IN ('bounce','bounced','dropped','failed','complained','spamreport','suppressed') THEN error ELSE NULL END,
             sent_at = CASE WHEN $2 = 'sent' THEN NOW() ELSE sent_at END, updated_at = NOW() WHERE id = $1`,
            [delivery.id, result.skipped ? 'skipped' : 'sent', result.provider || null,
              result.messageId && !['dry-run', 'brevo', 'resend', 'sendgrid'].includes(result.messageId) ? String(result.messageId).slice(0, 255) : null]
          );
        } catch (err) {
          const safeError = String(err.message || 'Delivery failed').slice(0, ERROR_LIMIT);
          await query(
            "UPDATE communication_deliveries SET status = 'failed', error = $2, updated_at = NOW() WHERE id = $1",
            [delivery.id, safeError]
          );
        }
      }));
      completed += batch.length;
      updateProgress(pending.length ? Math.round((completed / pending.length) * 100) : 100);
      if (start + CHANNEL_LIMIT < pending.length) await delay(200);
    }

    const { rows: counts } = await query(
      `SELECT COUNT(*) FILTER (WHERE status = 'sent')::int AS sent,
              COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
              COUNT(*) FILTER (WHERE status = 'skipped')::int AS skipped
       FROM communication_deliveries WHERE church_id = $1 AND communication_id = $2`, [churchId, id]
    );
    const stats = counts[0] || { sent: 0, failed: 0, skipped: 0 };
    const finalStatus = stats.failed > 0 || stats.sent === 0 ? 'failed' : 'sent';
    const { rows: errors } = stats.failed > 0 ? await query(
      `SELECT error FROM communication_deliveries WHERE church_id = $1 AND communication_id = $2 AND status = 'failed' AND error IS NOT NULL ORDER BY created_at LIMIT 3`, [churchId, id]
    ) : { rows: [] };
    const lastError = errors.map((row) => row.error).filter(Boolean).join('; ').slice(0, ERROR_LIMIT) || null;
    await query(
      `UPDATE communications SET status = $3, sent_count = $4, failed_count = $5, total_count = $6,
       last_error = $7, sent_at = CASE WHEN $3 = 'sent' THEN NOW() ELSE sent_at END, updated_at = NOW()
       WHERE id = $1 AND church_id = $2`,
      [id, churchId, finalStatus, stats.sent, stats.failed, stats.sent + stats.failed + stats.skipped, lastError]
    );
    return { sent: stats.sent, failed: stats.failed, skipped: stats.skipped };
  } catch (err) {
    await query(
      `UPDATE communications SET status = 'queued', delivery_attempt = delivery_attempt + 1, last_error = $3, updated_at = NOW()
       WHERE id = $1 AND church_id = $2 AND status = 'sending'`, [id, churchId, String(err.message || 'Worker failed').slice(0, ERROR_LIMIT)]
    ).catch(() => {});
    await query(
      `UPDATE communication_deliveries SET status = 'queued', updated_at = NOW()
       WHERE church_id = $1 AND communication_id = $2 AND status = 'sending'`, [churchId, id]
    ).catch(() => {});
    logger.error('Communication job failed', { id, error: err.message });
    throw err;
  } finally {
    if (heartbeat) clearInterval(heartbeat);
  }
}

async function enqueueCommunication(id, churchId, attempt) {
  return queue.enqueue('send-communication', { id, churchId }, {
    attempts: 3,
    jobId: `communication-${id}-${attempt}`,
  });
}

async function requeuePendingCommunicationJobs() {
  const { rows } = await query(
    `UPDATE communications SET status = 'queued', delivery_attempt = delivery_attempt + 1, updated_at = NOW()
     WHERE status = 'sending' AND updated_at < NOW() - INTERVAL '15 minutes'
     RETURNING id, church_id, delivery_attempt`
  );
  await query(
    `UPDATE communication_deliveries SET status = 'queued', updated_at = NOW()
     WHERE status = 'sending' AND communication_id IN (SELECT id FROM communications WHERE status = 'queued')`
  );
  const { rows: queued } = await query(
    "SELECT id, church_id, delivery_attempt FROM communications WHERE status = 'queued' ORDER BY created_at LIMIT 100"
  );
  const jobs = [...new Map([...rows, ...queued].map((item) => [item.id, item])).values()];
  for (const item of jobs) {
    await enqueueCommunication(item.id, item.church_id, item.delivery_attempt || 1);
  }
  return jobs.length;
}

module.exports = { processCommunicationJob, enqueueCommunication, requeuePendingCommunicationJobs };
