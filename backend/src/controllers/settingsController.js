const path = require('path');
const fs = require('fs');
const { query } = require('../config/database');
const bcrypt = require('bcryptjs');
const logger = require('../config/logger');
const { sendEmail, verifyBrevoConnection, getEmailServiceStatus } = require('../services/emailService');
const { sendSMS, sendWhatsApp } = require('../services/smsService');
const { encryptSecretsDeep, decryptSecretsDeep, decryptSecret } = require('../services/credentialCrypto');

const MASKED_SECRET = '••••••••';
const PAYMENT_SECRET_KEYS = ['paystackSecretKey', 'flutterwaveSecretKey', 'flutterwaveSecretHash'];

// Provider credentials have dedicated endpoints that return masked values.
// Keep the general church settings response safe for every authenticated role.
const sanitizeChurchForClient = (church) => {
  if (!church) return church;
  const safe = { ...church };
  if (safe.settings && typeof safe.settings === 'object') {
    safe.settings = { ...safe.settings };
    delete safe.settings.messaging;
  }
  if (safe.payment_settings && typeof safe.payment_settings === 'object') {
    safe.payment_settings = { ...safe.payment_settings };
    for (const key of PAYMENT_SECRET_KEYS) {
      if (safe.payment_settings[key]) safe.payment_settings[key] = MASKED_SECRET;
    }
  }
  return safe;
};

const preserveMaskedPaymentSecrets = (incoming, current) => {
  const merged = { ...current, ...incoming };
  for (const key of PAYMENT_SECRET_KEYS) {
    if (typeof incoming?.[key] === 'string' && incoming[key].includes('••')) {
      merged[key] = current?.[key] || '';
    }
  }
  return merged;
};

const mergeMaskedCredentials = (stored, incoming) => {
  const merged = { ...(stored || {}), ...(incoming || {}) };
  for (const [key, value] of Object.entries(incoming || {})) {
    if (typeof value === 'string' && value.includes('••')) merged[key] = stored?.[key] || '';
  }
  return merged;
};
const getChurchSettings = async (req, res) => {
  try {
    const { rows } = await query(
      'SELECT * FROM churches WHERE id = $1', [req.churchId]
    );
    if (!rows[0]) return res.status(404).json({ success: false, message: 'Church not found' });
    return res.json({ success: true, data: sanitizeChurchForClient(rows[0]) });
  } catch (err) { return res.status(500).json({ success: false, message: 'Server error' }); }
};

const updateChurchSettings = async (req, res) => {
  const {
    name, address, city, state, country, phone, email, website,
    denomination, timezone, currency, logoUrl, bannerUrl,
    tagline, mission, vision, socialLinks, pastors, settings, paymentSettings,
    customDomain
  } = req.body;
  try {
    let finalSettings = null;
    if (settings !== undefined && settings !== null) {
      const { rows: currentRows } = await query('SELECT settings FROM churches WHERE id = $1', [req.churchId]);
      const currentSettings = currentRows[0]?.settings || {};
      const incoming = typeof settings === 'string' ? JSON.parse(settings) : settings;
      delete incoming.messaging;
      finalSettings = JSON.stringify({ ...currentSettings, ...incoming });
    }

    let finalPaymentSettings = null;
    if (paymentSettings !== undefined && paymentSettings !== null) {
      const { rows: currentRows } = await query('SELECT payment_settings FROM churches WHERE id = $1', [req.churchId]);
      const currentPay = currentRows[0]?.payment_settings || {};
      const incoming = typeof paymentSettings === 'string' ? JSON.parse(paymentSettings) : paymentSettings;
      finalPaymentSettings = JSON.stringify(encryptSecretsDeep(preserveMaskedPaymentSecrets(incoming, currentPay), { required: true }));
    }

    const cleanDomain = customDomain !== undefined
      ? (customDomain ? customDomain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '') : null)
      : undefined;

    const { rows } = await query(
      `UPDATE churches SET
        name = COALESCE($2, name),
        address = COALESCE($3, address),
        city = COALESCE($4, city),
        state = COALESCE($5, state),
        country = COALESCE($6, country),
        phone = COALESCE($7, phone),
        email = COALESCE($8, email),
        website = COALESCE($9, website),
        denomination = COALESCE($10, denomination),
        timezone = COALESCE($11, timezone),
        currency = COALESCE($12, currency),
        logo_url = COALESCE($13, logo_url),
        banner_url = COALESCE($14, banner_url),
        tagline = COALESCE($15, tagline),
        mission = COALESCE($16, mission),
        vision = COALESCE($17, vision),
        social_links = COALESCE($18, social_links),
        pastors = COALESCE($19, pastors),
        settings = COALESCE($20, settings),
        payment_settings = COALESCE($21, payment_settings),
        custom_domain = CASE WHEN $22::text IS NOT NULL AND $22::text = '' THEN NULL WHEN $22::text IS NOT NULL THEN $22::text ELSE custom_domain END,
        updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [
        req.churchId, name, address, city, state, country, phone, email, website,
        denomination, timezone, currency, logoUrl, bannerUrl,
        tagline, mission, vision,
        socialLinks ? (typeof socialLinks === 'string' ? socialLinks : JSON.stringify(socialLinks)) : null,
        pastors ? (typeof pastors === 'string' ? pastors : JSON.stringify(pastors)) : null,
        finalSettings,
        finalPaymentSettings,
        cleanDomain !== undefined ? cleanDomain : null,
      ]
    );
    return res.json({ success: true, data: sanitizeChurchForClient(rows[0]), message: 'Settings updated' });
  } catch (err) {
    logger.error('updateChurchSettings failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

const changePassword = async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword) return res.status(400).json({ success: false, message: 'Both passwords required' });
  if (newPassword.length < 8) return res.status(400).json({ success: false, message: 'Password must be at least 8 characters' });
  try {
    const { rows } = await query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
    const isMatch = await bcrypt.compare(currentPassword, rows[0].password_hash);
    if (!isMatch) return res.status(400).json({ success: false, message: 'Current password is incorrect' });
    const hash = await bcrypt.hash(newPassword, 12);
    await query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, req.user.id]);
    return res.json({ success: true, message: 'Password changed successfully' });
  } catch (err) { return res.status(500).json({ success: false, message: 'Server error' }); }
};

const updateProfile = async (req, res) => {
  const { firstName, lastName, phone, avatarUrl } = req.body;
  try {
    const { rows } = await query(
      `UPDATE users SET
        first_name = COALESCE($2, first_name),
        last_name = COALESCE($3, last_name),
        phone = COALESCE($4, phone),
        avatar_url = COALESCE($5, avatar_url)
       WHERE id = $1
       RETURNING id, first_name, last_name, email, phone, role, avatar_url`,
      [req.user.id, firstName, lastName, phone, avatarUrl]
    );
    return res.json({ success: true, data: rows[0], message: 'Profile updated' });
  } catch (err) { return res.status(500).json({ success: false, message: 'Server error' }); }
};

const getChurchStats = async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT
        (SELECT COUNT(*) FROM members WHERE church_id = $1 AND membership_status = 'active') as active_members,
        (SELECT COUNT(*) FROM branches WHERE church_id = $1 AND is_active = true) as branches,
        (SELECT COUNT(*) FROM users WHERE church_id = $1 AND is_active = true) as staff_users,
        (SELECT COUNT(*) FROM departments WHERE church_id = $1 AND is_active = true) as departments,
        (SELECT COUNT(*) FROM events WHERE church_id = $1) as total_events,
        (SELECT COUNT(*) FROM transactions WHERE church_id = $1) as total_transactions`,
      [req.churchId]
    );
    return res.json({ success: true, data: rows[0] });
  } catch (err) { return res.status(500).json({ success: false, message: 'Server error' }); }
};

// ── Messaging Configuration ───────────────────────────────────

const ALLOWED_MESSAGING_KEYS = [
  'email', 'sms', 'whatsapp',
];

const getMessagingConfig = async (req, res) => {
  try {
    const { rows } = await query('SELECT settings FROM churches WHERE id = $1', [req.churchId]);
    const messaging = decryptSecretsDeep(rows[0]?.settings?.messaging || {});
    // Mask sensitive keys for the frontend
    const masked = {};
    const platformBrevoConfigured = Boolean(process.env.BREVO_API_KEY || process.env.BRAVO_API_KEY);
    const envProvider = (process.env.EMAIL_PROVIDER || '').toLowerCase();
    const defaultProvider = ['brevo', 'resend', 'sendgrid', 'smtp'].includes(envProvider)
      ? envProvider
      : platformBrevoConfigured ? 'brevo'
        : process.env.RESEND_API_KEY ? 'resend'
          : process.env.SENDGRID_API_KEY ? 'sendgrid' : 'smtp';
    const platformEmailConfigured = defaultProvider === 'brevo' ? platformBrevoConfigured
      : defaultProvider === 'resend' ? Boolean(process.env.RESEND_API_KEY)
        : defaultProvider === 'sendgrid' ? Boolean(process.env.SENDGRID_API_KEY)
          : Boolean(process.env.SMTP_HOST && process.env.SMTP_USER);
    if (messaging.email) {
      masked.email = {
        provider: messaging.email.provider || defaultProvider,
        fromEmail: messaging.email.fromEmail || '',
        fromName: messaging.email.fromName || '',
        replyTo: messaging.email.replyTo || '',
        smtpHost: messaging.email.smtpHost || '',
        smtpPort: messaging.email.smtpPort || '587',
        smtpSecure: messaging.email.smtpSecure ?? false,
        smtpUser: messaging.email.smtpUser || '',
        smtpPass: messaging.email.smtpPass ? '••••••••' : '',
        brevoApiKey: messaging.email.brevoApiKey ? '••••••••' : '',
        sendgridApiKey: messaging.email.sendgridApiKey ? '••••••••' : '',
        resendApiKey: messaging.email.resendApiKey ? '••••••••' : '',
        sendgridWebhookPublicKey: messaging.email.sendgridWebhookPublicKey ? '••••••••' : '',
        resendWebhookSecret: messaging.email.resendWebhookSecret ? '••••••••' : '',
        enabled: messaging.email.enabled ?? platformEmailConfigured,
        platformBrevoConfigured,
      };
    } else {
      masked.email = {
        provider: defaultProvider,
        fromEmail: '',
        fromName: '',
        replyTo: '',
        smtpHost: '',
        smtpPort: '587',
        smtpSecure: false,
        smtpUser: '',
        smtpPass: '',
        brevoApiKey: '',
        sendgridApiKey: '',
        resendApiKey: '',
        sendgridWebhookPublicKey: '',
        resendWebhookSecret: '',
        enabled: platformEmailConfigured,
        platformBrevoConfigured,
      };
    }
    if (messaging.sms) {
      masked.sms = {
        provider: messaging.sms.provider || (messaging.sms.termiiApiKey ? 'termii' : (messaging.sms.twilioSid ? 'twilio' : (messaging.sms.customWebhookUrl ? 'custom' : 'termii'))),
        termiiApiKey: messaging.sms.termiiApiKey ? '••••••••' : '',
        termiiSenderId: messaging.sms.termiiSenderId || '',
        termiiChannel: messaging.sms.termiiChannel || 'generic',
        twilioSid: messaging.sms.twilioSid ? messaging.sms.twilioSid.substring(0, 8) + '••••••••' : '',
        twilioAuthToken: messaging.sms.twilioAuthToken ? '••••••••' : '',
        twilioPhone: messaging.sms.twilioPhone || '',
        customWebhookUrl: messaging.sms.customWebhookUrl || '',
        httpMethod: messaging.sms.httpMethod || 'POST',
        customHeaders: messaging.sms.customHeaders ? '••••••••' : '',
        bodyTemplate: messaging.sms.bodyTemplate || '',
        senderId: messaging.sms.senderId || '',
        enabled: messaging.sms.enabled ?? false,
      };
    } else {
      masked.sms = { provider: 'termii', termiiApiKey: '', termiiSenderId: '', termiiChannel: 'generic', twilioSid: '', twilioAuthToken: '', twilioPhone: '', customWebhookUrl: '', httpMethod: 'POST', customHeaders: '', bodyTemplate: '', senderId: '', enabled: false };
    }
    if (messaging.whatsapp) {
      masked.whatsapp = {
        provider: messaging.whatsapp.provider || 'meta',
        metaAccessToken: messaging.whatsapp.metaAccessToken ? '••••••••' : '',
        metaPhoneNumberId: messaging.whatsapp.metaPhoneNumberId || '',
        metaBusinessAccountId: messaging.whatsapp.metaBusinessAccountId || '',
        whatsappNumber: messaging.whatsapp.whatsappNumber || '',
        twilioSid: messaging.whatsapp.twilioSid ? messaging.whatsapp.twilioSid.substring(0, 8) + '••••••••' : '',
        twilioAuthToken: messaging.whatsapp.twilioAuthToken ? '••••••••' : '',
        customWebhookUrl: messaging.whatsapp.customWebhookUrl || '',
        httpMethod: messaging.whatsapp.httpMethod || 'POST',
        customHeaders: messaging.whatsapp.customHeaders ? '••••••••' : '',
        bodyTemplate: messaging.whatsapp.bodyTemplate || '',
        enabled: messaging.whatsapp.enabled ?? false,
      };
    } else {
      masked.whatsapp = {
        provider: 'meta',
        metaAccessToken: '',
        metaPhoneNumberId: '',
        metaBusinessAccountId: '',
        whatsappNumber: '',
        twilioSid: '',
        twilioAuthToken: '',
        customWebhookUrl: '',
        httpMethod: 'POST',
        customHeaders: '',
        bodyTemplate: '',
        enabled: false,
      };
    }
    return res.json({ success: true, data: masked });
  } catch (err) {
    logger.error('getMessagingConfig error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

const updateMessagingConfig = async (req, res) => {
  const { email, sms, whatsapp } = req.body;
  try {
    // Load current settings
    const { rows } = await query('SELECT settings FROM churches WHERE id = $1', [req.churchId]);
    const currentSettings = rows[0]?.settings || {};
    const currentMessaging = currentSettings.messaging || {};

    // Merge — preserve masked values (don't overwrite with '••••••••')
    const newMessaging = {};
    if (email) {
      const prev = currentMessaging.email || {};
      newMessaging.email = {
        provider: email.provider || prev.provider || 'brevo',
        fromEmail: email.fromEmail ?? prev.fromEmail,
        fromName: email.fromName ?? prev.fromName,
        replyTo: email.replyTo ?? prev.replyTo,
        smtpHost: email.smtpHost ?? prev.smtpHost,
        smtpPort: email.smtpPort ?? prev.smtpPort,
        smtpSecure: email.smtpSecure !== undefined ? Boolean(email.smtpSecure) : (prev.smtpSecure ?? false),
        smtpUser: email.smtpUser ?? prev.smtpUser,
        smtpPass: (email.smtpPass && !email.smtpPass.includes('••')) ? email.smtpPass : prev.smtpPass,
        brevoApiKey: (email.brevoApiKey && !email.brevoApiKey.includes('••')) ? email.brevoApiKey : prev.brevoApiKey,
        sendgridApiKey: (email.sendgridApiKey && !email.sendgridApiKey.includes('••')) ? email.sendgridApiKey : prev.sendgridApiKey,
        resendApiKey: (email.resendApiKey && !email.resendApiKey.includes('••')) ? email.resendApiKey : prev.resendApiKey,
        sendgridWebhookPublicKey: (email.sendgridWebhookPublicKey && !email.sendgridWebhookPublicKey.includes('••')) ? email.sendgridWebhookPublicKey : prev.sendgridWebhookPublicKey,
        resendWebhookSecret: (email.resendWebhookSecret && !email.resendWebhookSecret.includes('••')) ? email.resendWebhookSecret : prev.resendWebhookSecret,
        enabled: email.enabled ?? prev.enabled ?? false,
      };
    } else {
      newMessaging.email = currentMessaging.email || {};
    }
    if (sms) {
      const prev = currentMessaging.sms || {};
      newMessaging.sms = {
        provider: sms.provider || prev.provider || 'termii',
        termiiApiKey: (sms.termiiApiKey && !sms.termiiApiKey.includes('••')) ? sms.termiiApiKey : prev.termiiApiKey,
        termiiSenderId: sms.termiiSenderId ?? prev.termiiSenderId,
        termiiChannel: sms.termiiChannel ?? prev.termiiChannel,
        twilioSid: (sms.twilioSid && !sms.twilioSid.includes('••')) ? sms.twilioSid : prev.twilioSid,
        twilioAuthToken: (sms.twilioAuthToken && !sms.twilioAuthToken.includes('••')) ? sms.twilioAuthToken : prev.twilioAuthToken,
        twilioPhone: sms.twilioPhone ?? prev.twilioPhone,
        customWebhookUrl: sms.customWebhookUrl ?? prev.customWebhookUrl,
        httpMethod: sms.httpMethod ?? prev.httpMethod,
        customHeaders: (sms.customHeaders && !sms.customHeaders.includes('••')) ? sms.customHeaders : prev.customHeaders,
        bodyTemplate: sms.bodyTemplate ?? prev.bodyTemplate,
        senderId: sms.senderId ?? prev.senderId,
        enabled: sms.enabled ?? prev.enabled ?? false,
      };
    } else {
      newMessaging.sms = currentMessaging.sms || {};
    }
    if (whatsapp) {
      const prev = currentMessaging.whatsapp || {};
      newMessaging.whatsapp = {
        provider: whatsapp.provider || prev.provider || 'meta',
        metaAccessToken: (whatsapp.metaAccessToken && !whatsapp.metaAccessToken.includes('••')) ? whatsapp.metaAccessToken : prev.metaAccessToken,
        metaPhoneNumberId: whatsapp.metaPhoneNumberId ?? prev.metaPhoneNumberId,
        metaBusinessAccountId: whatsapp.metaBusinessAccountId ?? prev.metaBusinessAccountId,
        whatsappNumber: whatsapp.whatsappNumber ?? prev.whatsappNumber,
        twilioSid: (whatsapp.twilioSid && !whatsapp.twilioSid.includes('••')) ? whatsapp.twilioSid : prev.twilioSid,
        twilioAuthToken: (whatsapp.twilioAuthToken && !whatsapp.twilioAuthToken.includes('••')) ? whatsapp.twilioAuthToken : prev.twilioAuthToken,
        customWebhookUrl: whatsapp.customWebhookUrl ?? prev.customWebhookUrl,
        httpMethod: whatsapp.httpMethod ?? prev.httpMethod,
        customHeaders: (whatsapp.customHeaders && !whatsapp.customHeaders.includes('••')) ? whatsapp.customHeaders : prev.customHeaders,
        bodyTemplate: whatsapp.bodyTemplate ?? prev.bodyTemplate,
        enabled: whatsapp.enabled ?? prev.enabled ?? false,
      };
    } else {
      newMessaging.whatsapp = currentMessaging.whatsapp || {};
    }

    const updatedSettings = { ...currentSettings, messaging: encryptSecretsDeep(newMessaging, { required: true }) };
    await query(
      'UPDATE churches SET settings = $2, updated_at = NOW() WHERE id = $1',
      [req.churchId, JSON.stringify(updatedSettings)]
    );
    return res.json({ success: true, message: 'Messaging settings saved' });
  } catch (err) {
    logger.error('updateMessagingConfig error', { error: err.message });
    if (err.message?.includes('CREDENTIAL_ENCRYPTION_KEY')) return res.status(503).json({ success: false, message: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

const testMessaging = async (req, res) => {
  const { channel, recipient, config } = req.body;
  if (!channel || !recipient) return res.status(400).json({ success: false, message: 'Channel and recipient required' });

  try {
    const { rows } = await query('SELECT settings, name FROM churches WHERE id = $1', [req.churchId]);
    const churchFullSettings = rows[0]?.settings || {};
    const storedMessaging = decryptSecretsDeep(churchFullSettings?.messaging || {});
    const storedEmail = storedMessaging.email || {};
    const incomingEmail = channel === 'email' && config ? {
      ...config,
      smtpPass: (config.smtpPass && !config.smtpPass.includes('••')) ? config.smtpPass : storedEmail.smtpPass,
      brevoApiKey: (config.brevoApiKey && !config.brevoApiKey.includes('••')) ? config.brevoApiKey : storedEmail.brevoApiKey,
      sendgridApiKey: (config.sendgridApiKey && !config.sendgridApiKey.includes('••')) ? config.sendgridApiKey : storedEmail.sendgridApiKey,
      resendApiKey: (config.resendApiKey && !config.resendApiKey.includes('••')) ? config.resendApiKey : storedEmail.resendApiKey,
    } : storedEmail;

    const churchSettings = {
      ...churchFullSettings,
      messaging: {
        ...storedMessaging,
        ...(config ? { [channel]: channel === 'email' ? incomingEmail : mergeMaskedCredentials(storedMessaging[channel], config) } : {})
      },
      email: incomingEmail,
      sms: {
        ...(storedMessaging.sms || {}),
        ...(channel === 'sms' && config ? mergeMaskedCredentials(storedMessaging.sms, config) : {})
      },
      whatsapp: {
        ...(storedMessaging.whatsapp || {}),
        ...(channel === 'whatsapp' && config ? mergeMaskedCredentials(storedMessaging.whatsapp, config) : {})
      },
    };
    const churchName = rows[0]?.name || 'ChurchOS';

    if (channel === 'email') {
      const result = await sendEmail({
        to: recipient,
        subject: `Test Email from ${churchName}`,
        html: `<h2>Hello from ${churchName}!</h2><p>This is a test email sent from your ChurchOS messaging settings. If you received this, your email configuration is working correctly.</p><p><em>Sent at ${new Date().toLocaleString()}</em></p>`,
        strictProvider: true,
        tags: ['settings-test'],
      }, churchSettings);
      if (result?.messageId === 'dry-run') {
        return res.status(400).json({
          success: false,
          message: `Email provider "${incomingEmail.provider || 'brevo'}" is not configured yet (no API key or SMTP credentials found).`,
        });
      }
      return res.json({ success: true, message: `Test email sent successfully to ${recipient}`, data: result });
    }

    if (channel === 'sms') {
      const result = await sendSMS({
        to: recipient,
        body: `Test SMS from ${churchName} (ChurchOS). Your SMS configuration is active and working! Sent at ${new Date().toLocaleString()}.`,
      }, churchSettings);
      if (result && result.sent === 0 && result.failed > 0) {
        return res.status(400).json({ success: false, message: `SMS delivery failed via ${result.provider || 'provider'}. Please verify your API key, Sender ID, or account balance.` });
      }
      return res.json({ success: true, message: `Test SMS sent successfully to ${recipient}`, data: result });
    }

    if (channel === 'whatsapp') {
      const result = await sendWhatsApp({
        to: recipient,
        body: `Test WhatsApp message from ${churchName} (ChurchOS). Your WhatsApp configuration is active and working! Sent at ${new Date().toLocaleString()}.`,
      }, churchSettings);
      if (result && result.sent === 0 && result.failed > 0) {
        return res.status(400).json({ success: false, message: `WhatsApp message failed via ${result.provider || 'provider'}. Please check your access token or recipient number.` });
      }
      return res.json({ success: true, message: `Test WhatsApp sent successfully to ${recipient}`, data: result });
    }

    return res.status(400).json({ success: false, message: 'Invalid channel. Use email, sms, or whatsapp.' });
  } catch (err) {
    logger.error('testMessaging error', { channel, error: err.message });
    let friendlyMessage = err.message;
    if (channel === 'email' && (err.message?.includes('timeout') || err.code === 'ETIMEDOUT' || err.code === 'ECONNREFUSED')) {
      friendlyMessage = `Connection timed out connecting to your SMTP server. Cloud containers often block raw outbound socket ports (25, 465, 587). Switch Email Delivery Provider to "Brevo API" or "Resend API" (HTTPS Port 443).`;
    } else if (channel === 'email' && (err.message?.includes('Invalid login') || err.responseCode === 535 || err.message?.includes('BadCredentials'))) {
      friendlyMessage = `Mail authentication rejected: Your SMTP username or password was not accepted by the host.`;
    }
    return res.status(500).json({ success: false, message: friendlyMessage });
  }
};

const uploadBrandingAsset = async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: 'No file uploaded' });
  }

  try {
    const storageService = require('../services/storageService');
    const fileBuffer = req.file.buffer || fs.readFileSync(req.file.path);
    const uploaded = await storageService.uploadFile({
      buffer: fileBuffer,
      filename: req.file.originalname || req.file.filename,
      mimetype: req.file.mimetype,
      folder: 'branding',
    });

    const url = uploaded.url;
    if (req.file.path && fs.existsSync(req.file.path)) {
      const finalLocalPath = path.resolve(storageService.uploadDir, uploaded.key.replace(/^\/uploads\//, ''));
      if (path.resolve(req.file.path) !== finalLocalPath) {
        try { fs.unlinkSync(req.file.path); } catch { }
      }
    }

    const assetType = req.body?.assetType || req.query?.assetType;
    if (assetType === 'logo') {
      await query('UPDATE churches SET logo_url = $1, updated_at = NOW() WHERE id = $2', [url, req.churchId]);
    } else if (assetType === 'banner') {
      await query('UPDATE churches SET banner_url = $1, updated_at = NOW() WHERE id = $2', [url, req.churchId]);
    }

    return res.json({
      success: true,
      data: {
        url,
        storage: uploaded.storage,
        filename: req.file.originalname,
        size: req.file.size,
        mimetype: req.file.mimetype,
        assetType: assetType || 'general',
      },
      message: 'Asset uploaded and stored successfully',
    });
  } catch (err) {
    logger.error('uploadBrandingAsset failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Failed to upload asset' });
  }
};

const getEmailStatus = async (req, res) => {
  try {
    const { rows } = await query('SELECT settings FROM churches WHERE id = $1', [req.churchId]);
    const churchSettings = rows[0]?.settings || {};
    const status = getEmailServiceStatus(churchSettings);
    const churchKey = decryptSecret(churchSettings?.messaging?.email?.brevoApiKey);
    const brevoHealth = (status.effectiveProvider === 'brevo' || status.platformBrevoConfigured || status.churchBrevoConfigured)
      ? await verifyBrevoConnection(churchKey)
      : { connected: false, error: 'Brevo not configured' };

    return res.json({
      success: true,
      data: {
        ...status,
        brevoHealth,
      },
    });
  } catch (err) {
    logger.error('getEmailStatus error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Failed to inspect email service status' });
  }
};

module.exports = {
  getChurchSettings,
  updateChurchSettings,
  changePassword,
  updateProfile,
  getChurchStats,
  getMessagingConfig,
  updateMessagingConfig,
  testMessaging,
  getEmailStatus,
  uploadBrandingAsset,
};
