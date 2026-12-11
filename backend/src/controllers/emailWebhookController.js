const crypto = require('crypto');
const { query, getClient } = require('../config/database');
const { decryptSecretsDeep } = require('../services/credentialCrypto');
const { normalizedEmail } = require('../services/emailPreferenceService');
const logger = require('../config/logger');

const equalText = (left, right) => {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

function verifyResend(req, signingSecret) {
  const headers = req.headers;
  const id = headers['svix-id'];
  const timestamp = headers['svix-timestamp'];
  const signatures = String(headers['svix-signature'] || '').split(/\s+/);
  const timestampNumber = Number(timestamp);
  const tolerance = Number(process.env.EMAIL_WEBHOOK_TOLERANCE_SECONDS || 300);
  if (!id || !timestamp || !Number.isFinite(timestampNumber) || Math.abs(Date.now() / 1000 - timestampNumber) > tolerance) return false;
  const encodedSecret = String(signingSecret || '').replace(/^whsec_/, '');
  let key;
  try { key = Buffer.from(encodedSecret, 'base64'); } catch { return false; }
  if (!key.length) return false;
  const expected = crypto.createHmac('sha256', key)
    .update(`${id}.${timestamp}.${req.rawBody?.toString('utf8') || ''}`)
    .digest('base64');
  return signatures.some((entry) => {
    const [version, value] = entry.split(',', 2);
    return version === 'v1' && equalText(value, expected);
  });
}

function verifySendGrid(req, publicKey) {
  const signature = req.headers['x-twilio-email-event-webhook-signature'];
  const timestamp = req.headers['x-twilio-email-event-webhook-timestamp'];
  if (!signature || !timestamp || !req.rawBody) return false;
  try {
    const key = crypto.createPublicKey(publicKey);
    const signed = Buffer.concat([Buffer.from(String(timestamp)), req.rawBody]);
    return crypto.verify('sha256', signed, key, Buffer.from(signature, 'base64'));
  } catch { return false; }
}

function normalizedEvents(provider, payload, req) {
  if (provider === 'sendgrid') {
    if (!Array.isArray(payload)) return [];
    return payload.map((event) => ({
      id: event.sg_event_id || `${event.sg_message_id || 'message'}:${event.event}:${event.email}:${event.timestamp}`,
      type: String(event.event || '').toLowerCase(),
      email: event.email,
      messageId: event.sg_message_id || event['smtp-id'] || null,
      timestamp: event.timestamp,
      detail: event.reason || event.response || null,
      hardBounce: event.event === 'bounce' && /^5/.test(String(event.status || '')),
    }));
  }
  if (provider === 'resend') {
    const data = payload?.data || {};
    const recipients = Array.isArray(data.to) ? data.to : [data.to || data.email].filter(Boolean);
    if (payload?.type === 'contact.updated' && data.unsubscribed && data.email) {
      return [{ id: req.headers['svix-id'], type: 'unsubscribe', email: data.email }];
    }
    return recipients.map((email) => ({
      id: `${req.headers['svix-id'] || payload?.id || 'event'}:${email}`,
      type: String(payload?.type || '').replace(/^email\./, '').toLowerCase(),
      email,
      messageId: data.email_id || null,
      timestamp: payload?.created_at,
      detail: data.bounce?.message || data.error?.message || data.reason || null,
      hardBounce: payload?.type === 'email.bounced' && String(data.bounce?.type || '').toLowerCase() === 'permanent',
    }));
  }
  return [];
}

function eventDate(value) {
  if (value === undefined || value === null || value === '') return null;
  const numeric = Number(value);
  const date = Number.isFinite(numeric) ? new Date(numeric < 100000000000 ? numeric * 1000 : numeric) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

const applyEvent = async (churchId, provider, event) => {
  const email = normalizedEmail(event.email);
  if (!event.id || (!email && !event.messageId)) return false;
  const eventType = event.type;
  const isDelivered = ['delivered'].includes(eventType);
  const isFailure = ['bounce', 'bounced', 'dropped', 'failed', 'complained', 'spamreport', 'suppressed'].includes(eventType);
  const isUnsubscribe = ['unsubscribe', 'group_unsubscribe', 'group-unsubscribe'].includes(eventType);
  const reason = ['complained', 'spamreport'].includes(eventType) ? 'complaint' : 'hard_bounce';
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const inserted = await client.query(
      `INSERT INTO processed_webhooks (provider, event_id, payload_hash)
       VALUES ($1,$2,$3) ON CONFLICT (provider,event_id) DO NOTHING RETURNING id`,
      [`e:${churchId}:${provider}`, String(event.id).slice(0, 150), null]
    );
    if (!inserted.rows[0]) {
      await client.query('ROLLBACK');
      return false;
    }

    if (isUnsubscribe && email) {
      await client.query(
        `INSERT INTO email_preferences (church_id,email_normalized,status,consent_source,unsubscribed_at)
         VALUES ($1,$2,'unsubscribed',$3,NOW()) ON CONFLICT (church_id,email_normalized) DO UPDATE SET
         status='unsubscribed',consent_source=EXCLUDED.consent_source,unsubscribed_at=NOW(),updated_at=NOW()`,
        [churchId, email, provider]
      );
    }
    if ((event.hardBounce || ['complained', 'spamreport', 'suppressed'].includes(eventType)) && email) {
      await client.query(
        `INSERT INTO email_suppressions (church_id,email_normalized,reason,source,detail)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (church_id,email_normalized) DO UPDATE SET
         reason=EXCLUDED.reason,source=EXCLUDED.source,detail=EXCLUDED.detail,created_at=NOW()`,
        [churchId, email, reason, provider, String(event.detail || eventType).slice(0, 500)]
      );
    }

    if (isDelivered || isFailure) {
      const updatedDelivery = await client.query(
        `WITH target AS (
           SELECT id FROM communication_deliveries
           WHERE church_id = $1 AND (provider = $2 OR (provider IS NULL AND status = 'sending'))
             AND status IN ('sent','failed','sending')
             AND (($3::text IS NOT NULL AND provider_message_id = $3)
               OR ($4::text <> '' AND lower(recipient_email) = $4 AND created_at > COALESCE($8::timestamptz, NOW()) - INTERVAL '30 days'
                   AND created_at <= COALESCE($8::timestamptz, NOW()) + INTERVAL '5 minutes'))
           ORDER BY CASE WHEN provider_message_id = $3 THEN 0 ELSE 1 END,
                    CASE WHEN $8::timestamptz IS NULL THEN created_at END DESC,
                    CASE WHEN $8::timestamptz IS NOT NULL THEN ABS(EXTRACT(EPOCH FROM (created_at - $8::timestamptz))) END
           LIMIT 1
         )
         UPDATE communication_deliveries d SET
           provider_status = $5,
           status = CASE WHEN $6 THEN 'failed' WHEN d.status = 'sending' THEN 'sent' ELSE d.status END,
           error = CASE WHEN $6 THEN LEFT(COALESCE($7, $5), 500) ELSE d.error END,
           updated_at = NOW()
         FROM target WHERE d.id = target.id
         RETURNING d.communication_id`,
        [churchId, provider, event.messageId || null, email, eventType, isFailure, event.detail || eventType, eventDate(event.timestamp)]
      );
      if (updatedDelivery.rows.length === 0 && email) {
        throw new Error('No matching communication delivery yet; provider should retry this webhook');
      }
      for (const { communication_id: communicationId } of updatedDelivery.rows) {
        await client.query(
          `UPDATE communications c SET
             sent_count = (SELECT COUNT(*)::int FROM communication_deliveries d WHERE d.communication_id = c.id AND d.status = 'sent'),
             failed_count = (SELECT COUNT(*)::int FROM communication_deliveries d WHERE d.communication_id = c.id AND d.status = 'failed'),
             status = CASE WHEN EXISTS (SELECT 1 FROM communication_deliveries d WHERE d.communication_id = c.id AND d.status = 'failed') THEN 'failed' ELSE c.status END,
             updated_at = NOW()
           WHERE c.id = $1 AND c.church_id = $2`, [communicationId, churchId]
        );
      }
    }
    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
};

const receiveEmailWebhook = async (req, res) => {
  const churchId = req.params.churchId;
  const provider = String(req.params.provider || '').toLowerCase();
  if (!['resend', 'sendgrid'].includes(provider)) return res.status(404).json({ success: false });
  try {
    const { rows } = await query('SELECT settings FROM churches WHERE id = $1', [churchId]);
    if (!rows[0]) return res.status(404).json({ success: false });
    const emailSettings = decryptSecretsDeep(rows[0].settings?.messaging?.email || {});
    const verified = provider === 'resend'
      ? Boolean(emailSettings.resendWebhookSecret && verifyResend(req, emailSettings.resendWebhookSecret))
      : Boolean(emailSettings.sendgridWebhookPublicKey && verifySendGrid(req, emailSettings.sendgridWebhookPublicKey));
    if (!verified) return res.status(401).json({ success: false, message: 'Webhook signature is invalid' });
    const events = normalizedEvents(provider, req.body, req);
    if (!events.length) return res.status(400).json({ success: false, message: 'No supported events found' });
    let processed = 0;
    for (const event of events) if (await applyEvent(churchId, provider, event)) processed += 1;
    logger.info('Email provider webhook processed', { churchId, provider, received: events.length, processed });
    return res.status(200).json({ success: true, received: events.length, processed });
  } catch (err) {
    logger.error('Email provider webhook failed', { provider, churchId, error: err.message });
    return res.status(500).json({ success: false });
  }
};

module.exports = { receiveEmailWebhook, verifyResend, verifySendGrid, normalizedEvents, eventDate };
