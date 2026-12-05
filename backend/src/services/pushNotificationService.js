const fs = require('fs');
const os = require('os');
const path = require('path');
const logger = require('../config/logger');
const { query } = require('../config/database');

let webpush = null;
try {
  webpush = require('web-push');
} catch (e) {
  logger.warn('web-push module not yet loaded, will initialize once installed');
}

class PushNotificationService {
  constructor() {
    this.initialized = false;
    this.vapidPublicKey = process.env.VAPID_PUBLIC_KEY || '';
    this.vapidPrivateKey = process.env.VAPID_PRIVATE_KEY || '';
    this.init();
  }

  init() {
    if (!webpush) {
      try {
        webpush = require('web-push');
      } catch {
        return;
      }
    }

    if (!this.vapidPublicKey || !this.vapidPrivateKey) {
      if (process.env.NODE_ENV === 'production') {
        logger.warn('VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY not configured; Web Push notifications disabled');
        return;
      }

      // Non-production convenience: store ephemeral keys outside the source repo
      const keysDir = process.env.UPLOAD_DIR ? path.resolve(process.env.UPLOAD_DIR) : os.tmpdir();
      const keysFile = path.join(keysDir, '.vapid.json');
      if (fs.existsSync(keysFile)) {
        try {
          const saved = JSON.parse(fs.readFileSync(keysFile, 'utf8'));
          this.vapidPublicKey = saved.publicKey;
          this.vapidPrivateKey = saved.privateKey;
        } catch {}
      }

      if (!this.vapidPublicKey || !this.vapidPrivateKey) {
        try {
          if (!fs.existsSync(keysDir)) fs.mkdirSync(keysDir, { recursive: true });
          const generated = webpush.generateVAPIDKeys();
          this.vapidPublicKey = generated.publicKey;
          this.vapidPrivateKey = generated.privateKey;
          fs.writeFileSync(keysFile, JSON.stringify(generated, null, 2), 'utf8');
          logger.info('Generated ephemeral non-production VAPID keys for Web Push Notifications');
        } catch (e) {
          logger.warn('Failed to generate VAPID keys:', { error: e.message });
          return;
        }
      }
    }

    try {
      webpush.setVapidDetails(
        process.env.VAPID_EMAIL || 'mailto:notifications@themobilemissionary.org',
        this.vapidPublicKey,
        this.vapidPrivateKey
      );
      this.initialized = true;
      logger.info('Web Push Service initialized with VAPID configuration');
    } catch (err) {
      logger.warn('Web Push VAPID setup failed:', { error: err.message });
    }
  }

  getPublicKey() {
    if (!this.initialized) this.init();
    return this.vapidPublicKey;
  }

  /**
   * Standardize active, persistent heads-up notification payloads so every push
   * pops up prominently on phones and desktops rather than fading passively.
   */
  formatPushPayload(payload = {}) {
    return {
      title: payload.title || 'ChurchOS Alert',
      body: payload.body || 'You have an active update from ChurchOS.',
      icon: payload.icon || '/logo.png',
      badge: payload.badge || '/favicon.png',
      tag: payload.tag || `churchos-alert-${Date.now()}`,
      renotify: payload.renotify !== false,
      requireInteraction: payload.requireInteraction !== false,
      vibrate: Array.isArray(payload.vibrate) ? payload.vibrate : [250, 100, 250, 100, 300],
      url: payload.url || '/',
      category: payload.category || payload.type || 'general',
      timestamp: Date.now(),
      data: payload.data || {},
    };
  }

  async dispatchToSubscriptions(tableName, subs, payload) {
    if (!this.initialized) this.init();
    if (!webpush || !Array.isArray(subs) || subs.length === 0) {
      return { sent: 0, failed: 0 };
    }

    let sent = 0;
    let failed = 0;
    const bodyString = JSON.stringify(this.formatPushPayload(payload));

    for (const sub of subs) {
      const pushConfig = {
        endpoint: sub.endpoint,
        keys: {
          p256dh: sub.keys_p256dh,
          auth: sub.keys_auth,
        },
      };

      try {
        await webpush.sendNotification(pushConfig, bodyString, { urgency: 'high', TTL: 86400 });
        sent++;
      } catch (err) {
        failed++;
        if (err.statusCode === 404 || err.statusCode === 410) {
          await query(`DELETE FROM ${tableName} WHERE id = $1`, [sub.id]).catch(() => {});
        } else {
          logger.warn('Web push delivery failed to endpoint:', { tableName, status: err.statusCode, message: err.message });
        }
      }
    }

    return { sent, failed };
  }

  /**
   * Save or update a staff user's browser/phone push subscription
   */
  async subscribeUser({ churchId, userId, subscription, userAgent }) {
    if (!subscription || !subscription.endpoint || !subscription.keys) {
      throw new Error('Invalid subscription object');
    }

    const { endpoint, keys } = subscription;
    const { p256dh, auth } = keys;

    const { rows } = await query(
      `INSERT INTO user_push_subscriptions (
        church_id, user_id, endpoint, keys_p256dh, keys_auth, user_agent, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, NOW())
      ON CONFLICT (endpoint)
      DO UPDATE SET
        church_id = EXCLUDED.church_id,
        user_id = EXCLUDED.user_id,
        keys_p256dh = EXCLUDED.keys_p256dh,
        keys_auth = EXCLUDED.keys_auth,
        user_agent = EXCLUDED.user_agent,
        updated_at = NOW()
      RETURNING *`,
      [churchId, userId, endpoint, p256dh, auth, userAgent || null]
    );

    return rows[0];
  }

  async unsubscribeUser({ endpoint, userId }) {
    if (endpoint) {
      await query(`DELETE FROM user_push_subscriptions WHERE endpoint = $1`, [endpoint]);
    } else if (userId) {
      await query(`DELETE FROM user_push_subscriptions WHERE user_id = $1`, [userId]);
    }
    return { success: true };
  }

  async getUserDeviceCount({ churchId, userId }) {
    const { rows } = await query(
      `SELECT COUNT(*)::int AS count FROM user_push_subscriptions WHERE church_id = $1 AND user_id = $2`,
      [churchId, userId]
    );
    return rows[0]?.count || 0;
  }

  /**
   * Send active push pop-up notification to a specific staff user
   */
  async sendPushToUser(userId, payload) {
    if (!userId) return { sent: 0, failed: 0 };
    const res = await query(
      `SELECT * FROM user_push_subscriptions WHERE user_id = $1`,
      [userId]
    );
    return this.dispatchToSubscriptions('user_push_subscriptions', res?.rows || [], payload);
  }

  /**
   * Send active push pop-up notification to a list of staff user IDs
   */
  async sendPushToUsers(userIds, payload) {
    const uniqueIds = Array.from(new Set((userIds || []).filter(Boolean)));
    if (uniqueIds.length === 0) return { sent: 0, failed: 0 };

    const res = await query(
      `SELECT * FROM user_push_subscriptions WHERE user_id = ANY($1::uuid[])`,
      [uniqueIds]
    );
    return this.dispatchToSubscriptions('user_push_subscriptions', res?.rows || [], payload);
  }

  /**
   * Send active push pop-up notification to active staff in a church (optionally filtered by roles/branch)
   */
  async sendPushToChurchStaff(churchId, payload, { roles = null, branchId = null } = {}) {
    if (!churchId) return { sent: 0, failed: 0 };
    const params = [churchId];
    let roleFilter = '';
    if (Array.isArray(roles) && roles.length > 0) {
      params.push(roles);
      roleFilter = ` AND u.role = ANY($${params.length}::text[])`;
    }
    let branchFilter = '';
    if (branchId) {
      params.push(branchId);
      branchFilter = ` AND (u.branch_id IS NULL OR u.branch_id = $${params.length})`;
    }

    const res = await query(
      `SELECT ups.*
       FROM user_push_subscriptions ups
       JOIN users u ON u.id = ups.user_id
       WHERE ups.church_id = $1
         AND u.is_active = true${roleFilter}${branchFilter}`,
      params
    );
    return this.dispatchToSubscriptions('user_push_subscriptions', res?.rows || [], payload);
  }

  /**
   * Save or update a member's browser/phone push subscription
   */
  async subscribe({ churchId, memberId, subscription, userAgent }) {
    if (!subscription || !subscription.endpoint || !subscription.keys) {
      throw new Error('Invalid subscription object');
    }

    const { endpoint, keys } = subscription;
    const { p256dh, auth } = keys;

    const { rows } = await query(
      `INSERT INTO member_push_subscriptions (
        church_id, member_id, endpoint, keys_p256dh, keys_auth, user_agent, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, NOW())
      ON CONFLICT (endpoint)
      DO UPDATE SET
        church_id = EXCLUDED.church_id,
        member_id = EXCLUDED.member_id,
        keys_p256dh = EXCLUDED.keys_p256dh,
        keys_auth = EXCLUDED.keys_auth,
        user_agent = EXCLUDED.user_agent,
        updated_at = NOW()
      RETURNING *`,
      [churchId, memberId, endpoint, p256dh, auth, userAgent || null]
    );

    // Also ensure notification preferences row exists
    await query(
      `INSERT INTO member_notification_preferences (church_id, member_id)
       VALUES ($1, $2)
       ON CONFLICT (church_id, member_id) DO NOTHING`,
      [churchId, memberId]
    );

    return rows[0];
  }

  /**
   * Remove a subscription by endpoint
   */
  async unsubscribe({ endpoint }) {
    await query(`DELETE FROM member_push_subscriptions WHERE endpoint = $1`, [endpoint]);
    return { success: true };
  }

  /**
   * Send a push notification to all devices belonging to a member
   */
  async sendPushToMember(memberId, payload) {
    if (!this.initialized) this.init();
    if (!webpush) return { sent: 0, failed: 0 };

    const res = await query(
      `SELECT mps.*, mnp.push_enabled
       FROM member_push_subscriptions mps
       LEFT JOIN member_notification_preferences mnp
         ON mnp.member_id = mps.member_id AND mnp.church_id = mps.church_id
       WHERE mps.member_id = $1`,
      [memberId]
    );
    const subs = res?.rows || [];

    if (!subs.length) return { sent: 0, failed: 0 };
    if (subs[0].push_enabled === false) return { sent: 0, optedOut: true };

    return this.dispatchToSubscriptions('member_push_subscriptions', subs, payload);
  }

  /**
   * Send broadcast push notification to members of a church
   */
  async sendPushToChurch(churchId, payload, { topic = 'general' } = {}) {
    if (!this.initialized) this.init();
    if (!webpush) return { sent: 0, failed: 0 };

    let topicFilter = '';
    if (topic === 'devotionals') topicFilter = 'AND (mnp.notify_devotionals IS NULL OR mnp.notify_devotionals = true)';
    else if (topic === 'prayers') topicFilter = 'AND (mnp.notify_prayers IS NULL OR mnp.notify_prayers = true)';
    else if (topic === 'announcements') topicFilter = 'AND (mnp.notify_announcements IS NULL OR mnp.notify_announcements = true)';
    else if (topic === 'events') topicFilter = 'AND (mnp.notify_events IS NULL OR mnp.notify_events = true)';
    else if (topic === 'giving') topicFilter = 'AND (mnp.notify_giving IS NULL OR mnp.notify_giving = true)';

    const res = await query(
      `SELECT mps.*
       FROM member_push_subscriptions mps
       LEFT JOIN member_notification_preferences mnp
         ON mnp.member_id = mps.member_id AND mnp.church_id = mps.church_id
       WHERE mps.church_id = $1
         AND (mnp.push_enabled IS NULL OR mnp.push_enabled = true)
         ${topicFilter}`,
      [churchId]
    );
    const subs = res?.rows || [];

    if (!subs.length) return { sent: 0, failed: 0 };

    return this.dispatchToSubscriptions('member_push_subscriptions', subs, payload);
  }
}

const pushNotificationService = new PushNotificationService();
module.exports = pushNotificationService;
