const crypto = require('crypto');

const PREFIX = 'enc:v1:';
const SENSITIVE_KEY = /(api.?key|auth.?token|access.?token|smtp.?pass|password|secret.?key|secret.?hash|client.?secret|twilio.?sid|customHeaders|webhook.?secret|webhook.?public.?key)/i;

function encryptionKey() {
  const raw = process.env.CREDENTIAL_ENCRYPTION_KEY || '';
  if (!raw) return null;
  if (/^[0-9a-f]{64}$/i.test(raw)) return Buffer.from(raw, 'hex');
  const decoded = Buffer.from(raw, 'base64');
  if (decoded.length === 32) return decoded;
  throw new Error('CREDENTIAL_ENCRYPTION_KEY must be 32 bytes encoded as 64 hex characters or base64');
}

function isEncrypted(value) {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

function encryptSecret(value, { required = false } = {}) {
  if (typeof value !== 'string' || value.length === 0 || value.includes('••') || isEncrypted(value)) return value;
  const key = encryptionKey();
  if (!key) {
    if (required) throw new Error('CREDENTIAL_ENCRYPTION_KEY is required before saving provider credentials');
    return value;
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${ciphertext.toString('base64')}`;
}

function decryptSecret(value) {
  if (!isEncrypted(value)) return value;
  const key = encryptionKey();
  if (!key) throw new Error('CREDENTIAL_ENCRYPTION_KEY is required to read encrypted provider credentials');
  const parts = value.slice(PREFIX.length).split(':');
  if (parts.length !== 3) throw new Error('Encrypted credential has an invalid format');
  const [iv, tag, ciphertext] = parts.map((part) => Buffer.from(part, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

function transformSecrets(value, transform) {
  if (Array.isArray(value)) return value.map((item) => transformSecrets(item, transform));
  if (!value || typeof value !== 'object') return value;
  const result = {};
  for (const [key, child] of Object.entries(value)) {
    result[key] = SENSITIVE_KEY.test(key) && (!child || typeof child !== 'object')
      ? transform(child)
      : transformSecrets(child, transform);
  }
  return result;
}

const encryptSecretsDeep = (value, options) => transformSecrets(value, (secret) => encryptSecret(secret, options));
const decryptSecretsDeep = (value) => transformSecrets(value, decryptSecret);

module.exports = { encryptSecret, decryptSecret, encryptSecretsDeep, decryptSecretsDeep, isEncrypted };
