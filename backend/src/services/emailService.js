const nodemailer = require('nodemailer');
const https = require('https');
const logger = require('../config/logger');
const { decryptSecretsDeep } = require('./credentialCrypto');

const BREVO_API_URL = 'https://api.brevo.com/v3/smtp/email';
const BREVO_ACCOUNT_URL = 'https://api.brevo.com/v3/account';
const BREVO_BATCH_SIZE = 50;
const RETRYABLE_HTTP_CODES = new Set([429, 500, 502, 503, 504]);
const RETRYABLE_NET_CODES = new Set(['ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED', 'EPIPE']);

let smtpTransporter = null;

/**
 * Extract valid, deduplicated email addresses from a string or array of strings.
 */
function normalizeRecipients(to) {
  const rawList = Array.isArray(to) ? to : [to];
  const seen = new Set();
  const valid = [];
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  for (const item of rawList) {
    if (!item || typeof item !== 'string') continue;
    const trimmed = item.trim();
    const angleMatch = trimmed.match(/<([^>]+)>/);
    const extracted = (angleMatch ? angleMatch[1] : trimmed).trim();
    if (!emailRegex.test(extracted)) continue;
    const key = extracted.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      valid.push(extracted);
    }
  }
  return valid;
}

/**
 * Convert HTML content into clean plain-text email fallback without leaking style/script tags.
 */
function htmlToPlainText(html = '') {
  return String(html)
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<(br|hr)\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getRetryDelayMs(attempt, retryAfterHeader) {
  if (process.env.NODE_ENV === 'test') return 5;
  if (retryAfterHeader) {
    const secs = Number(retryAfterHeader);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(secs * 1000, 10000);
    }
  }
  return 500 * Math.pow(2, attempt - 1);
}

/**
 * Low-level HTTPS JSON helper with timeout support.
 */
function requestJson({ url, method = 'POST', headers = {}, body = null, timeoutMs = 15000 }) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      url,
      { method, headers, timeout: timeoutMs },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = raw ? JSON.parse(raw) : {};
          } catch {
            parsed = null;
          }
          resolve({
            statusCode: res.statusCode || 0,
            headers: res.headers || {},
            data: parsed,
            raw,
          });
        });
      }
    );
    req.on('timeout', () => {
      const err = new Error(`HTTPS request to ${url} timed out after ${timeoutMs}ms`);
      err.code = 'ETIMEDOUT';
      req.destroy(err);
    });
    req.on('error', (err) => reject(err));
    if (body) req.write(body);
    req.end();
  });
}

function getSmtpTransporter(cfg) {
  const host = cfg?.smtpHost || process.env.SMTP_HOST;
  const user = cfg?.smtpUser || process.env.SMTP_USER;
  const pass = cfg?.smtpPass || process.env.SMTP_PASS;
  const rawPort = cfg?.smtpPort || process.env.SMTP_PORT;
  const port = parseInt(rawPort || (cfg?.smtpSecure ? '465' : '465'), 10);
  // Port 465 is always direct TLS/SSL in nodemailer. Port 587/25 use STARTTLS (secure = false).
  const isDirectSsl = port === 465 || Boolean(cfg?.smtpSecure && port !== 587);
  const secure = isDirectSsl;
  const effectivePort = isDirectSsl ? 465 : port;

  if (!host || !user) return null;

  const transportOptions = {
    host,
    port: effectivePort,
    secure,
    auth: { user, pass },
    tls: {
      rejectUnauthorized: false, // Prevents failures with private church mail servers or self-signed certs
    },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
  };

  if (!cfg) {
    if (smtpTransporter) return smtpTransporter;
    smtpTransporter = nodemailer.createTransport(transportOptions);
    return smtpTransporter;
  }

  return nodemailer.createTransport(transportOptions);
}

/**
 * Send transactional or batched email via Brevo API v3 with retries and per-recipient privacy.
 */
async function sendBrevoEmail(
  { fromEmail, fromName, replyTo, to, subject, html, text, tags, headers },
  apiKey,
  { maxRetries = 3 } = {}
) {
  const recipients = normalizeRecipients(to);
  if (recipients.length === 0) {
    return { accepted: [], messageId: 'no-valid-recipients', messageIds: [], provider: 'brevo', batches: 0 };
  }

  const plainText = text || htmlToPlainText(html);
  const sender = {
    email: fromEmail,
    ...(fromName ? { name: fromName } : {}),
  };

  // Chunk into batches of BREVO_BATCH_SIZE. For >1 recipients, use messageVersions
  // so every member receives an individualized email without exposing other addresses.
  const chunks = [];
  for (let i = 0; i < recipients.length; i += BREVO_BATCH_SIZE) {
    chunks.push(recipients.slice(i, i + BREVO_BATCH_SIZE));
  }

  const messageIds = [];

  for (const chunk of chunks) {
    const payloadObj = {
      sender,
      subject,
      htmlContent: html,
      textContent: plainText || subject,
      ...(replyTo ? { replyTo: { email: replyTo } } : {}),
      ...(Array.isArray(tags) && tags.length ? { tags } : {}),
      ...(headers && Object.keys(headers).length ? { headers } : {}),
    };

    if (chunk.length === 1) {
      payloadObj.to = [{ email: chunk[0] }];
    } else {
      payloadObj.messageVersions = chunk.map((email) => ({ to: [{ email }] }));
    }

    const payload = JSON.stringify(payloadObj);

    let lastErr = null;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const res = await requestJson({
          url: BREVO_API_URL,
          method: 'POST',
          headers: {
            'api-key': apiKey,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'Content-Length': Buffer.byteLength(payload),
          },
          body: payload,
          timeoutMs: 15000,
        });

        if (res.statusCode >= 200 && res.statusCode < 300) {
          if (res.data?.messageId) messageIds.push(res.data.messageId);
          if (Array.isArray(res.data?.messageIds)) messageIds.push(...res.data.messageIds);
          lastErr = null;
          break;
        }

        const errMsg = res.data?.message || res.raw || `Brevo failed with status ${res.statusCode}`;
        const err = new Error(`Brevo API error (${res.statusCode}): ${errMsg}`);
        err.statusCode = res.statusCode;
        err.code = res.data?.code;

        if (!RETRYABLE_HTTP_CODES.has(res.statusCode) || attempt === maxRetries) {
          throw err;
        }

        lastErr = err;
        const delay = getRetryDelayMs(attempt, res.headers?.['retry-after']);
        logger.warn('Brevo transient error, retrying', {
          statusCode: res.statusCode,
          attempt,
          delayMs: delay,
        });
        await sleep(delay);
      } catch (err) {
        const isRetryableNet = RETRYABLE_NET_CODES.has(err.code) || /timed out/i.test(err.message || '');
        const isRetryableHttp = RETRYABLE_HTTP_CODES.has(err.statusCode);
        if ((!isRetryableNet && !isRetryableHttp) || attempt === maxRetries) {
          throw err;
        }
        lastErr = err;
        const delay = getRetryDelayMs(attempt);
        logger.warn('Brevo network timeout/error, retrying', {
          error: err.message,
          attempt,
          delayMs: delay,
        });
        await sleep(delay);
      }
    }

    if (lastErr) throw lastErr;
  }

  return {
    accepted: recipients,
    messageId: messageIds[0] || 'brevo',
    messageIds,
    provider: 'brevo',
    batches: chunks.length,
  };
}

/**
 * Verify Brevo API key health via /v3/account.
 */
async function verifyBrevoConnection(apiKey) {
  const key = apiKey || process.env.BREVO_API_KEY || process.env.BRAVO_API_KEY;
  if (!key) {
    return { connected: false, error: 'No Brevo API key configured' };
  }
  try {
    const res = await requestJson({
      url: BREVO_ACCOUNT_URL,
      method: 'GET',
      headers: {
        'api-key': key,
        Accept: 'application/json',
      },
      timeoutMs: 10000,
    });
    if (res.statusCode >= 200 && res.statusCode < 300) {
      return {
        connected: true,
        email: res.data?.email || null,
        companyName: res.data?.companyName || null,
        plan: res.data?.plan || [],
      };
    }
    return {
      connected: false,
      statusCode: res.statusCode,
      error: res.data?.message || `Brevo verification failed (${res.statusCode})`,
    };
  } catch (err) {
    return { connected: false, error: err.message };
  }
}

/**
 * Send email via Resend API directly.
 */
async function sendResendEmail({ from, to, subject, html, text, headers }, apiKey) {
  const payload = JSON.stringify({
    from,
    to: Array.isArray(to) ? to : [to],
    subject,
    html,
    text: text || htmlToPlainText(html),
    ...(headers && Object.keys(headers).length ? { headers } : {}),
  });

  const res = await requestJson({
    url: 'https://api.resend.com/emails',
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(payload),
    },
    body: payload,
    timeoutMs: 12000,
  });

  if (res.statusCode >= 200 && res.statusCode < 300) {
    return { accepted: to, messageId: res.data?.id || 'resend', provider: 'resend' };
  }
  throw new Error(res.data?.message || res.raw || `Resend failed with status ${res.statusCode}`);
}

/**
 * Inspect effective provider and credentials without triggering delivery.
 */
function resolveProvider(cfg = {}, { strictProvider = false } = {}) {
  const platformBrevoKey = process.env.BREVO_API_KEY || process.env.BRAVO_API_KEY || '';
  const brevoApiKey = cfg.brevoApiKey || platformBrevoKey;
  const resendApiKey = cfg.resendApiKey || process.env.RESEND_API_KEY || '';
  const sendgridApiKey = cfg.sendgridApiKey || process.env.SENDGRID_API_KEY || '';
  const hasChurchSmtp = Boolean(cfg.smtpHost && cfg.smtpUser);
  const hasEnvSmtp = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER);

  const requested = cfg.provider || process.env.EMAIL_PROVIDER || '';

  const isConfigured = {
    brevo: Boolean(brevoApiKey),
    resend: Boolean(resendApiKey),
    sendgrid: Boolean(sendgridApiKey),
    smtp: cfg.provider === 'smtp' ? hasChurchSmtp : (hasChurchSmtp || hasEnvSmtp),
  };

  let activeProvider = requested;
  let routedViaPlatformFallback = false;

  if (!activeProvider) {
    if (isConfigured.brevo) activeProvider = 'brevo';
    else if (isConfigured.resend) activeProvider = 'resend';
    else if (isConfigured.sendgrid) activeProvider = 'sendgrid';
    else activeProvider = 'smtp';
  } else if (!isConfigured[activeProvider] && !strictProvider && platformBrevoKey) {
    // Across-the-board default: churches without custom credentials seamlessly route via platform Brevo
    activeProvider = 'brevo';
    routedViaPlatformFallback = true;
  }

  return {
    activeProvider,
    requestedProvider: requested || activeProvider,
    routedViaPlatformFallback,
    platformBrevoKey,
    brevoApiKey,
    resendApiKey,
    sendgridApiKey,
  };
}

function getEmailServiceStatus(churchSettings) {
  const cfg = decryptSecretsDeep(churchSettings?.messaging?.email || churchSettings?.email || {});
  const resolution = resolveProvider(cfg);
  return {
    effectiveProvider: resolution.activeProvider,
    configuredProvider: cfg.provider || null,
    platformBrevoConfigured: Boolean(resolution.platformBrevoKey),
    churchBrevoConfigured: Boolean(cfg.brevoApiKey),
    routedViaPlatformFallback: resolution.routedViaPlatformFallback,
  };
}

/**
 * Send an email via Brevo (primary platform provider), Resend, SendGrid, or custom SMTP.
 * Includes retry handling and automatic failover to platform Brevo on non-strict deliveries.
 *
 * @param {{ to: string | string[], subject: string, html: string, text?: string, replyTo?: string, fromEmail?: string, fromName?: string, tags?: string[], strictProvider?: boolean }} options
 * @param {object} [churchSettings] - messaging config or church settings JSONB
 */
async function sendEmail({ to, subject, html, text, replyTo, fromEmail: optFromEmail, fromName: optFromName, tags, headers, strictProvider = false }, churchSettings) {
  const cfg = decryptSecretsDeep(churchSettings?.messaging?.email || churchSettings?.email || {});
  const fromEmail = optFromEmail || cfg.fromEmail || process.env.BREVO_FROM_EMAIL || process.env.EMAIL_FROM || process.env.SMTP_FROM || 'noreply@themobilemissionary.org';
  const fromName = optFromName || cfg.fromName || process.env.BREVO_FROM_NAME || process.env.EMAIL_FROM_NAME || 'ChurchOS';
  const effectiveReplyTo = replyTo || cfg.replyTo || process.env.BREVO_REPLY_TO || undefined;
  const formattedFrom = fromName ? `"${fromName}" <${fromEmail}>` : fromEmail;
  const recipients = normalizeRecipients(to);

  if (recipients.length === 0) {
    logger.warn('sendEmail skipped: no valid recipient email addresses', { subject });
    return { accepted: [], messageId: 'no-valid-recipients' };
  }

  const {
    activeProvider: provider,
    platformBrevoKey,
    brevoApiKey,
    resendApiKey,
    sendgridApiKey,
    routedViaPlatformFallback,
  } = resolveProvider(cfg, { strictProvider });

  if (routedViaPlatformFallback) {
    logger.info('Email routed through platform Brevo relay (church custom provider unconfigured)', {
      configuredProvider: cfg.provider || 'none',
      recipients: recipients.length,
      subject,
    });
  }

  const runBrevo = async (keyToUse) => {
    if (!keyToUse) {
      logger.info('Brevo (dry run — no API key)', { to: recipients, subject });
      return { accepted: recipients, messageId: 'dry-run', provider: 'brevo' };
    }
    const res = await sendBrevoEmail(
      {
        fromEmail,
        fromName,
        replyTo: effectiveReplyTo,
        to: recipients,
        subject,
        html,
        text,
        tags,
        headers,
      },
      keyToUse
    );
    logger.info('Email sent via Brevo', {
      to: recipients.length,
      batches: res.batches,
      subject,
      messageId: res.messageId,
    });
    return res;
  };

  // ── 1. Brevo API v3 (Primary Platform Provider) ──
  if (provider === 'brevo') {
    const key = routedViaPlatformFallback ? platformBrevoKey : brevoApiKey;
    return runBrevo(key);
  }

  // Helper for live across-the-board failover to platform Brevo if a custom church provider errors
  const tryFailoverToBrevo = async (primaryErr) => {
    if (strictProvider || !platformBrevoKey) throw primaryErr;
    logger.warn(`Primary email provider (${provider}) failed, failing over to platform Brevo`, {
      error: primaryErr.message,
      to: recipients.length,
      subject,
    });
    const fallbackRes = await runBrevo(platformBrevoKey);
    return { ...fallbackRes, failoverFrom: provider };
  };

  // ── 2. Resend API ──
  if (provider === 'resend') {
    if (!resendApiKey) {
      logger.info('Resend (dry run — no API key)', { to: recipients, subject });
      return { accepted: recipients, messageId: 'dry-run', provider: 'resend' };
    }
    try {
      const res = await sendResendEmail(
        { from: formattedFrom, to: recipients, subject, html, text, headers },
        resendApiKey
      );
      logger.info('Email sent via Resend', { to: recipients.length, subject, messageId: res.messageId });
      return res;
    } catch (err) {
      return tryFailoverToBrevo(err);
    }
  }

  // ── 3. SendGrid API ──
  if (provider === 'sendgrid') {
    if (!sendgridApiKey) {
      logger.info('SendGrid (dry run — no API key)', { to: recipients, subject });
      return { accepted: recipients, messageId: 'dry-run', provider: 'sendgrid' };
    }
    const sgMail = require('@sendgrid/mail');
    sgMail.setApiKey(sendgridApiKey);
    const msg = {
      to: recipients,
      from: formattedFrom,
      ...(effectiveReplyTo ? { replyTo: effectiveReplyTo } : {}),
      ...(headers ? { headers } : {}),
      subject,
      html,
      text: text || htmlToPlainText(html),
    };
    try {
      const [response] = await sgMail.send(msg, recipients.length > 1);
      logger.info('Email sent via SendGrid', { statusCode: response.statusCode, to: recipients.length, subject });
      return { accepted: recipients, messageId: response.headers?.['x-message-id'] || 'sendgrid', provider: 'sendgrid' };
    } catch (err) {
      logger.error('SendGrid error', { error: err.message });
      return tryFailoverToBrevo(err);
    }
  }

  // ── 4. Custom / Standard SMTP (nodemailer) ──
  const transport = getSmtpTransporter(cfg.provider === 'smtp' ? cfg : null);
  if (!transport) {
    if (!strictProvider && platformBrevoKey) {
      return runBrevo(platformBrevoKey);
    }
    logger.info('Email (dry run — SMTP not configured)', { to: recipients.join(', '), subject });
    return { accepted: recipients, messageId: 'dry-run', provider: 'smtp' };
  }

  try {
    const info = await transport.sendMail({
      from: formattedFrom,
      to: recipients.join(', '),
      ...(effectiveReplyTo ? { replyTo: effectiveReplyTo } : {}),
      subject,
      html,
      text: text || htmlToPlainText(html),
    });

    logger.info('Email sent via SMTP', { messageId: info.messageId, to: recipients.length, subject });
    return info;
  } catch (err) {
    // Port 587 timeout failover to Port 465 Direct SSL/TLS
    const attemptedPort = parseInt(cfg?.smtpPort || '587', 10);
    if ((err.message?.includes('timeout') || err.code === 'ETIMEDOUT' || err.code === 'ECONNREFUSED') && cfg?.smtpHost && attemptedPort !== 465) {
      logger.warn(`SMTP connection timed out on port ${attemptedPort}. Auto-retrying via Port 465 (Direct SSL/TLS)...`, { host: cfg.smtpHost });
      try {
        const fallbackTransport = getSmtpTransporter({
          ...cfg,
          smtpPort: 465,
          smtpSecure: true,
        });
        const fallbackInfo = await fallbackTransport.sendMail({
          from: formattedFrom,
          to: recipients.join(', '),
          ...(effectiveReplyTo ? { replyTo: effectiveReplyTo } : {}),
          ...(headers ? { headers } : {}),
          subject,
          html,
          text: text || htmlToPlainText(html),
        });
        logger.info('Email sent successfully via SMTP failover (Port 465 SSL/TLS)', { messageId: fallbackInfo.messageId, to: recipients.length, subject });
        return fallbackInfo;
      } catch (fallbackErr) {
        logger.error('SMTP failover to Port 465 also failed', { error: fallbackErr.message, host: cfg.smtpHost });
      }
    }

    logger.error('SMTP send error', { error: err.message, host: cfg.smtpHost });
    return tryFailoverToBrevo(err);
  }
}

module.exports = {
  sendEmail,
  sendBrevoEmail,
  verifyBrevoConnection,
  getEmailServiceStatus,
  getSmtpTransporter,
  normalizeRecipients,
  htmlToPlainText,
  BREVO_BATCH_SIZE,
};
