/**
 * Environment variable validation — runs at startup.
 * Fails fast with a clear message if required vars are missing.
 */

// DATABASE_URL (Railway) can replace individual DB_* vars
const DB_REQUIRED = ['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'];
const ALWAYS_REQUIRED = ['JWT_SECRET', 'JWT_REFRESH_SECRET'];

const OPTIONAL_DEFAULTS = {
  PORT: '5000',
  NODE_ENV: 'development',
  DB_PORT: '5432',
  APP_URL: 'http://localhost:3000',
  JWT_EXPIRES_IN: '15m',
  JWT_REFRESH_EXPIRES_IN: '7d',
  APP_NAME: 'ChurchOS',
  SMTP_HOST: '',
  SMTP_PORT: '587',
  SMTP_USER: '',
  SMTP_PASS: '',
  SMTP_FROM: 'noreply@themobilemissionary.org',
  SMS_PROVIDER: '',
  TWILIO_SID: '',
  TWILIO_AUTH_TOKEN: '',
  TWILIO_PHONE: '',
  UPLOAD_DIR: process.env.RAILWAY_VOLUME_MOUNT_PATH || 'uploads',
  MAX_FILE_SIZE_MB: '50',
  SENTRY_DSN: '',
  SENTRY_TRACES_SAMPLE_RATE: '0.1',
  LOG_DRAIN_URL: '',
  CORS_ALLOWED_ORIGINS: '',
  CONTACT_NOTIFY_EMAIL: '',
  REDIS_URL: '',
  QUEUE_CONCURRENCY: '4',
  PAYSTACK_PUBLIC_KEY: '',
  PAYSTACK_SECRET_KEY: '',
  FLUTTERWAVE_PUBLIC_KEY: '',
  FLUTTERWAVE_SECRET_KEY: '',
  FLUTTERWAVE_SECRET_HASH: '',
};

function validateEnv() {
  const isProduction = process.env.NODE_ENV === 'production';
  const hasDbUrl = !!process.env.DATABASE_URL;
  const required = hasDbUrl ? ALWAYS_REQUIRED : [...ALWAYS_REQUIRED, ...DB_REQUIRED];
  const missing = required.filter((key) => !process.env[key]);

  if (missing.length > 0) {
    console.error('\n❌  Missing required environment variables:\n');
    missing.forEach((key) => console.error(`   • ${key}`));
    if (!hasDbUrl) console.error('   (or set DATABASE_URL instead of individual DB_* vars)');
    console.error('\nSet them in your .env file or system environment and restart.\n');
    process.exit(1);
  }

  if (isProduction) {
    const looksLikePlaceholder = (value) => /replace|change[_ -]?this|your[_ -]?secret|super[_ -]?secret|placeholder/i.test(value);
    const weakSecrets = ['JWT_SECRET', 'JWT_REFRESH_SECRET'].filter((key) => {
      const value = String(process.env[key] || '');
      return value.length < 32 || new Set(value).size < 12 || looksLikePlaceholder(value);
    });
    if (process.env.JWT_SECRET === process.env.JWT_REFRESH_SECRET) weakSecrets.push('JWT_SECRET and JWT_REFRESH_SECRET must differ');
    if (weakSecrets.length) throw new Error(`Production requires strong, distinct secrets: ${weakSecrets.join(', ')}`);

    const encryptionKey = String(process.env.CREDENTIAL_ENCRYPTION_KEY || '');
    const isHexKey = /^[0-9a-f]{64}$/i.test(encryptionKey);
    const isBase64Key = /^[A-Za-z0-9+/]+={0,2}$/.test(encryptionKey) && Buffer.from(encryptionKey, 'base64').length === 32;
    if (!isHexKey && !isBase64Key) {
      throw new Error('Production requires CREDENTIAL_ENCRYPTION_KEY as 32 bytes encoded in 64 hex characters or base64');
    }
    const decodedEncryptionKey = isHexKey ? Buffer.from(encryptionKey, 'hex') : Buffer.from(encryptionKey, 'base64');
    if (new Set(decodedEncryptionKey).size < 16) throw new Error('CREDENTIAL_ENCRYPTION_KEY must contain high-entropy key material');
    if (!process.env.REDIS_URL) throw new Error('Production requires REDIS_URL for durable communication delivery');
    if (hasDbUrl && process.env.DB_SSL === 'false') {
      throw new Error('Production DATABASE_URL connections must use TLS; remove DB_SSL=false');
    }
    if (hasDbUrl && process.env.DB_SSL_REJECT_UNAUTHORIZED === 'false') {
      throw new Error('Production DATABASE_URL connections must verify the TLS certificate; configure DB_CA_CERT for private CAs');
    }
    if (process.env.EMAIL_PREFERENCE_TOKEN_SECRET && process.env.EMAIL_PREFERENCE_TOKEN_SECRET.length < 32) {
      throw new Error('EMAIL_PREFERENCE_TOKEN_SECRET must be at least 32 characters when set');
    }
    if (process.env.EMAIL_PREFERENCE_TOKEN_SECRET && looksLikePlaceholder(process.env.EMAIL_PREFERENCE_TOKEN_SECRET)) {
      throw new Error('EMAIL_PREFERENCE_TOKEN_SECRET must be a real secret, not a placeholder');
    }
    const appOrigins = String(process.env.APP_URL || '').split(',').map((origin) => origin.trim()).filter(Boolean);
    const allowedOrigins = String(process.env.CORS_ALLOWED_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean);
    const allPublicUrlsUseHttps = (urls) => urls.every((value) => {
      try { return new URL(value).protocol === 'https:'; }
      catch { return false; }
    });
    if (!appOrigins.length || !allPublicUrlsUseHttps(appOrigins)) {
      throw new Error('Production requires APP_URL to contain valid HTTPS origins');
    }
    if (!allPublicUrlsUseHttps(allowedOrigins)) {
      throw new Error('Production CORS_ALLOWED_ORIGINS entries must be valid HTTPS origins');
    }
    if (process.env.EMAIL_PREFERENCE_BASE_URL && !allPublicUrlsUseHttps([process.env.EMAIL_PREFERENCE_BASE_URL])) {
      throw new Error('Production EMAIL_PREFERENCE_BASE_URL must be a valid HTTPS origin');
    }
  }

  // Apply optional defaults
  for (const [key, fallback] of Object.entries(OPTIONAL_DEFAULTS)) {
    if (!process.env[key]) process.env[key] = fallback;
  }
}

module.exports = { validateEnv };
