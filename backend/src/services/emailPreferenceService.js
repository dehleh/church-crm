const crypto = require('crypto');
const { query } = require('../config/database');

const normalizedEmail = (email) => String(email || '').trim().toLowerCase();
const secret = () => process.env.EMAIL_PREFERENCE_TOKEN_SECRET || process.env.JWT_SECRET;
const encryptionKey = () => crypto.createHash('sha256').update(secret() || 'missing-secret').digest();

function createPreferenceToken({ churchId, email }) {
  if (!secret()) throw new Error('JWT_SECRET or EMAIL_PREFERENCE_TOKEN_SECRET is required for email preferences');
  const payload = Buffer.from(JSON.stringify({
    churchId,
    email: normalizedEmail(email),
    exp: Math.floor(Date.now() / 1000) + (5 * 365 * 24 * 60 * 60),
  }));
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(payload), cipher.final()]);
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${ciphertext.toString('base64url')}`;
}

function verifyPreferenceToken(token) {
  const [version, iv, tag, ciphertext, ...extra] = String(token || '').split('.');
  if (version !== 'v1' || !iv || !tag || !ciphertext || extra.length || !secret()) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    const payload = Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()]);
    const data = JSON.parse(payload.toString('utf8'));
    if (!data.churchId || !data.email || data.exp < Math.floor(Date.now() / 1000)) return null;
    return { churchId: data.churchId, email: normalizedEmail(data.email) };
  } catch { return null; }
}

function preferenceUrl(churchId, email) {
  const base = (process.env.EMAIL_PREFERENCE_BASE_URL || process.env.APP_URL || `http://localhost:${process.env.PORT || 5000}`).split(',')[0].trim();
  const token = createPreferenceToken({ churchId, email });
  return new URL(`/api/email-preferences/${token}`, base).toString();
}

async function isEmailSuppressed(churchId, email) {
  const normalized = normalizedEmail(email);
  const { rows } = await query(
    `SELECT 1 FROM email_preferences WHERE church_id = $1 AND email_normalized = $2 AND status = 'unsubscribed'
     UNION ALL
     SELECT 1 FROM email_suppressions WHERE church_id = $1 AND email_normalized = $2
     LIMIT 1`, [churchId, normalized]
  );
  return rows.length > 0;
}

async function getEmailRecipientPolicy(churchId, recipients) {
  const emails = [...new Set((recipients || []).map((recipient) => normalizedEmail(recipient.email)).filter(Boolean))];
  if (!emails.length) return { subscribed: new Set(), suppressed: new Set() };
  const [preferences, unsubscribed, suppressions] = await Promise.all([
    query("SELECT email_normalized FROM email_preferences WHERE church_id = $1 AND status = 'subscribed' AND email_normalized = ANY($2::varchar[])", [churchId, emails]),
    query("SELECT email_normalized FROM email_preferences WHERE church_id = $1 AND status = 'unsubscribed' AND email_normalized = ANY($2::varchar[])", [churchId, emails]),
    query('SELECT email_normalized FROM email_suppressions WHERE church_id = $1 AND email_normalized = ANY($2::varchar[])', [churchId, emails]),
  ]);
  return {
    subscribed: new Set(preferences.rows.map((row) => normalizedEmail(row.email_normalized))),
    unsubscribed: new Set(unsubscribed.rows.map((row) => normalizedEmail(row.email_normalized))),
    suppressed: new Set(suppressions.rows.map((row) => normalizedEmail(row.email_normalized))),
  };
}

function canEmailRecipient(recipient, policy) {
  const email = normalizedEmail(recipient?.email);
  if (!email || policy.suppressed.has(email) || policy.unsubscribed?.has(email)) return false;
  return recipient.email_marketing_consent === true || policy.subscribed.has(email);
}

function appendPreferenceFooter(html, url) {
  return `${html || ''}<hr style="border:0;border-top:1px solid #e5e7eb;margin:24px 0 12px" />` +
    `<p style="font:12px/1.5 Arial,sans-serif;color:#6b7280">To manage church email preferences, <a href="${url}">visit this page</a> or reply to this email.</p>`;
}

module.exports = {
  normalizedEmail,
  createPreferenceToken,
  verifyPreferenceToken,
  preferenceUrl,
  isEmailSuppressed,
  getEmailRecipientPolicy,
  canEmailRecipient,
  appendPreferenceFooter,
};
