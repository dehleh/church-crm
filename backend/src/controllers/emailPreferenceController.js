const { query } = require('../config/database');
const { verifyPreferenceToken, normalizedEmail } = require('../services/emailPreferenceService');

const page = (message, token, status = 200) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Email preferences</title><body style="font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:12vh auto;padding:24px;color:#172033"><main><h1>Church email preferences</h1><p>${message}</p>${token ? `<form method="post"><input type="hidden" name="action" value="unsubscribe"><button style="padding:12px 18px;border:0;border-radius:8px;background:#1f3b76;color:white;font-weight:600;cursor:pointer">Unsubscribe from church email</button></form><form method="post" style="margin-top:12px"><input type="hidden" name="action" value="subscribe"><button style="padding:10px 14px;border:1px solid #cbd5e1;border-radius:8px;background:white;color:#172033;cursor:pointer">Keep receiving email</button></form>` : ''}</main></body></html>`;

const renderPreferences = async (req, res) => {
  const identity = verifyPreferenceToken(req.params.token);
  res.set('Cache-Control', 'no-store');
  if (!identity) return res.status(400).type('html').send(page('This email preference link is invalid or has expired.'));
  const { rows } = await query(
    `SELECT p.status, EXISTS (
       SELECT 1 FROM email_suppressions s WHERE s.church_id = $1 AND s.email_normalized = $2
     ) AS blocked
     FROM (SELECT 1) seed
     LEFT JOIN email_preferences p ON p.church_id = $1 AND p.email_normalized = $2`,
    [identity.churchId, identity.email]
  );
  const state = rows[0];
  const message = state?.blocked
    ? 'Delivery to this address is paused after a provider reported a bounce or complaint. Contact the church office if you believe this is incorrect.'
    : state?.status === 'unsubscribed'
      ? 'This address is unsubscribed from church email. You can keep it that way or choose to receive messages again.'
      : 'Choose whether this address should receive church email messages.';
  return res.type('html').send(page(message, state?.blocked ? null : req.params.token));
};

const updatePreferences = async (req, res) => {
  const identity = verifyPreferenceToken(req.params.token);
  res.set('Cache-Control', 'no-store');
  if (!identity) return res.status(400).type('html').send(page('This email preference link is invalid or has expired.'));
  const oneClickPost = String(req.body?.['List-Unsubscribe'] || '').toLowerCase() === 'one-click'
    || String(req.body || '').toLowerCase().includes('list-unsubscribe=one-click');
  const action = String(req.body?.action || '').toLowerCase();
  if (action === 'unsubscribe' || action === 'one-click' || oneClickPost) {
    await query(
      `INSERT INTO email_preferences (church_id, email_normalized, status, consent_source, unsubscribed_at)
       VALUES ($1,$2,'unsubscribed','unsubscribe_link',NOW())
       ON CONFLICT (church_id,email_normalized) DO UPDATE SET
         status = 'unsubscribed', consent_source = 'unsubscribe_link', unsubscribed_at = NOW(), updated_at = NOW()`,
      [identity.churchId, normalizedEmail(identity.email)]
    );
    return res.type('html').send(page('This address has been unsubscribed from church email. You can close this page.'));
  }
  if (action === 'subscribe') {
    const blocked = await query(
      'SELECT 1 FROM email_suppressions WHERE church_id = $1 AND email_normalized = $2',
      [identity.churchId, identity.email]
    );
    if (blocked.rows[0]) return res.status(409).type('html').send(page('This address cannot be re-subscribed because delivery is paused after a provider bounce or complaint.'));
    await query(
      `INSERT INTO email_preferences (church_id, email_normalized, status, consent_source, consent_at, unsubscribed_at)
       VALUES ($1,$2,'subscribed','preference_center',NOW(),NULL)
       ON CONFLICT (church_id,email_normalized) DO UPDATE SET
         status = 'subscribed', consent_source = 'preference_center', consent_at = NOW(), unsubscribed_at = NULL, updated_at = NOW()`,
      [identity.churchId, identity.email]
    );
    return res.type('html').send(page('Email preferences are updated. This address is subscribed to church email.'));
  }
  return res.status(400).type('html').send(page('Choose an email preference using one of the buttons on this page.', req.params.token));
};

module.exports = { renderPreferences, updatePreferences };
