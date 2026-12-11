const { query } = require('../config/database');
const { v4: uuidv4 } = require('uuid');
const { enqueueCommunication } = require('../services/communicationDeliveryService');
const logger = require('../config/logger');
const { getEmailRecipientPolicy, canEmailRecipient } = require('../services/emailPreferenceService');

const getCommunications = async (req, res) => {
  const { page = 1, limit = 20, channel, status } = req.query;
  const offset = (page - 1) * limit;
  try {
    let conditions = ['c.church_id = $1'];
    let params = [req.churchId];
    let idx = 2;
    if (channel) { conditions.push(`c.channel = $${idx++}`); params.push(channel); }
    if (status)  { conditions.push(`c.status = $${idx++}`);  params.push(status); }
    const where = conditions.join(' AND ');
    const countRes = await query(`SELECT COUNT(*) FROM communications c WHERE ${where}`, params);
    params.push(parseInt(limit), offset);
    const { rows } = await query(
      `SELECT c.*, u.first_name || ' ' || u.last_name as created_by_name
       FROM communications c
       LEFT JOIN users u ON u.id = c.created_by
       WHERE ${where} ORDER BY c.created_at DESC
       LIMIT $${idx} OFFSET $${idx+1}`, params
    );
    return res.json({ success: true, data: rows, pagination: { total: parseInt(countRes.rows[0].count), page: parseInt(page), limit: parseInt(limit), totalPages: Math.ceil(countRes.rows[0].count / limit) } });
  } catch (err) { return res.status(500).json({ success: false, message: 'Server error' }); }
};

const createCommunication = async (req, res) => {
  const { title, body, channel, audience, audienceFilter, scheduledAt, branchId, imageUrl } = req.body;
  try {
    const id = uuidv4();
    const finalBranch = req.branchId || branchId || null;
    const initialStatus = scheduledAt && new Date(scheduledAt) > new Date() ? 'scheduled' : 'draft';

    const { rows } = await query(
      `INSERT INTO communications (id, church_id, branch_id, title, body, channel, audience, audience_filter, scheduled_at, created_by, status, image_url)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [
        id, req.churchId, finalBranch, title, body, channel,
        audience || 'all', audienceFilter ? JSON.stringify(audienceFilter) : '{}',
        scheduledAt || null, req.user.id, initialStatus, imageUrl || null
      ]
    );
    return res.status(201).json({ success: true, data: rows[0] });
  } catch (err) {
    logger.error('createCommunication failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Resolve communication audience -> [{ id, email, phone, first_name, last_name }]
const resolveAudience = async (churchId, audience, filter = {}) => {
  const f = filter || {};
  const today = new Date().toISOString().slice(5, 10); // MM-DD
  switch (audience) {
    case 'first_timers': {
      const r = await query(
        `SELECT id, email, phone, first_name, last_name, email_marketing_consent FROM first_timers WHERE church_id=$1`,
        [churchId]
      );
      return r.rows;
    }
    case 'male_members': {
      const r = await query(
        `SELECT id, email, phone, first_name, last_name, email_marketing_consent FROM members
         WHERE church_id=$1 AND membership_status='active' AND gender='male'`,
        [churchId]
      );
      return r.rows;
    }
    case 'female_members': {
      const r = await query(
        `SELECT id, email, phone, first_name, last_name, email_marketing_consent FROM members
         WHERE church_id=$1 AND membership_status='active' AND gender='female'`,
        [churchId]
      );
      return r.rows;
    }
    case 'parents': {
      const r = await query(
        `SELECT DISTINCT id, email, phone, first_name, last_name, email_marketing_consent FROM members
         WHERE church_id=$1 AND membership_status='active'
           AND (COALESCE(children_count,0) > 0 OR COALESCE(teenagers_count,0) > 0 OR has_children = true OR marital_status='married')`,
        [churchId]
      );
      return r.rows;
    }
    case 'parents_children': {
      // Parents with Toddlers / Children (Ages 0 - 12)
      const r = await query(
        `SELECT DISTINCT p.id, p.email, p.phone, p.first_name, p.last_name
         FROM members p
         WHERE p.church_id = $1 AND p.membership_status = 'active'
           AND (p.family_role IN ('head', 'spouse', 'member') OR p.family_role IS NULL)
           AND (
             COALESCE(p.children_count, 0) > 0
             OR EXISTS (
               SELECT 1 FROM members c
               WHERE c.church_id = p.church_id
                 AND c.family_id = p.family_id
                 AND c.id != p.id
                 AND (
                   c.family_role = 'child'
                   OR c.membership_class = 'child'
                   OR (c.date_of_birth IS NOT NULL AND c.date_of_birth > CURRENT_DATE - INTERVAL '13 years')
                 )
             )
           )`,
        [churchId]
      );
      return r.rows;
    }
    case 'parents_teens': {
      // Parents with Teenagers (Ages 13 - 17)
      const r = await query(
        `SELECT DISTINCT p.id, p.email, p.phone, p.first_name, p.last_name
         FROM members p
         WHERE p.church_id = $1 AND p.membership_status = 'active'
           AND (p.family_role IN ('head', 'spouse', 'member') OR p.family_role IS NULL)
           AND (
             COALESCE(p.teenagers_count, 0) > 0
             OR EXISTS (
               SELECT 1 FROM members c
               WHERE c.church_id = p.church_id
                 AND c.family_id = p.family_id
                 AND c.id != p.id
                 AND (
                   c.membership_class = 'youth'
                   OR (c.date_of_birth IS NOT NULL AND c.date_of_birth <= CURRENT_DATE - INTERVAL '13 years' AND c.date_of_birth > CURRENT_DATE - INTERVAL '18 years')
                 )
             )
           )`,
        [churchId]
      );
      return r.rows;
    }
    case 'teens': {
      // Teenagers / Youth Members (Ages 13 - 17)
      const r = await query(
        `SELECT id, email, phone, first_name, last_name, email_marketing_consent FROM members
         WHERE church_id = $1 AND membership_status = 'active'
           AND (
             membership_class = 'youth'
             OR (date_of_birth IS NOT NULL AND date_of_birth <= CURRENT_DATE - INTERVAL '13 years' AND date_of_birth > CURRENT_DATE - INTERVAL '18 years')
           )`,
        [churchId]
      );
      return r.rows;
    }
    // ── Targeted Leadership & Category Audiences ───────────────────
    case 'hods': {
      // Heads of Department / Unit Heads
      const r = await query(
        `SELECT DISTINCT m.id, m.email, m.phone, m.first_name, m.last_name
         FROM members m
         LEFT JOIN departments d ON d.head_member_id = m.id AND d.is_active = true
         LEFT JOIN member_departments md ON md.member_id = m.id AND md.is_active = true AND md.role IN ('leader', 'coordinator', 'head')
         LEFT JOIN users u ON u.member_id = m.id
         WHERE m.church_id = $1 AND m.membership_status = 'active'
           AND (
             d.id IS NOT NULL
             OR md.id IS NOT NULL
             OR LOWER(COALESCE(m.designation, '')) IN ('hod', 'unit_head')
             OR LOWER(COALESCE(u.role, '')) = 'hod'
             OR m.leadership_title ILIKE '%hod%'
             OR m.leadership_title ILIKE '%unit head%'
             OR m.worker_role ILIKE '%hod%'
             OR m.worker_role ILIKE '%unit head%'
           )`,
        [churchId]
      );
      return r.rows;
    }
    case 'directors': {
      // Church Directors
      const r = await query(
        `SELECT DISTINCT m.id, m.email, m.phone, m.first_name, m.last_name
         FROM members m
         LEFT JOIN users u ON u.member_id = m.id
         WHERE m.church_id = $1 AND m.membership_status = 'active'
           AND (
             LOWER(COALESCE(m.designation, '')) = 'director'
             OR LOWER(COALESCE(u.role, '')) = 'director'
             OR m.leadership_title ILIKE '%director%'
           )`,
        [churchId]
      );
      return r.rows;
    }
    case 'pastors_ministers': {
      // Pastors and Ministers
      const r = await query(
        `SELECT DISTINCT m.id, m.email, m.phone, m.first_name, m.last_name
         FROM members m
         LEFT JOIN users u ON u.member_id = m.id
         WHERE m.church_id = $1 AND m.membership_status = 'active'
           AND (
             LOWER(COALESCE(m.designation, '')) IN ('pastor', 'minister')
             OR LOWER(COALESCE(u.role, '')) IN ('head_pastor', 'pastor')
             OR m.leadership_title ILIKE '%pastor%'
             OR m.leadership_title ILIKE '%minister%'
             OR m.worker_role ILIKE '%pastor%'
           )`,
        [churchId]
      );
      return r.rows;
    }
    case 'all_leaders': {
      // All Leaders (Pastors, Directors, HODs, Cell & Group Leaders)
      const r = await query(
        `SELECT DISTINCT m.id, m.email, m.phone, m.first_name, m.last_name
         FROM members m
         LEFT JOIN departments d ON d.head_member_id = m.id AND d.is_active = true
         LEFT JOIN member_departments md ON md.member_id = m.id AND md.is_active = true AND md.role IN ('leader', 'coordinator', 'head', 'assistant')
         LEFT JOIN member_groups mg ON mg.member_id = m.id AND mg.role IN ('leader', 'coordinator')
         LEFT JOIN fellowship_cells fc ON (fc.leader_member_id = m.id OR fc.assistant_leader_member_id = m.id) AND fc.is_active = true
         LEFT JOIN users u ON u.member_id = m.id
         WHERE m.church_id = $1 AND m.membership_status = 'active'
           AND (
             d.id IS NOT NULL
             OR md.id IS NOT NULL
             OR mg.id IS NOT NULL
             OR fc.id IS NOT NULL
             OR LOWER(COALESCE(m.designation, '')) IN ('pastor', 'director', 'hod', 'minister', 'elder', 'deacon', 'leader', 'unit_head')
             OR LOWER(COALESCE(u.role, '')) IN ('head_pastor', 'pastor', 'director', 'hod')
             OR m.leadership_title IS NOT NULL
             OR m.worker_role ILIKE '%leader%'
             OR m.worker_role ILIKE '%head%'
           )`,
        [churchId]
      );
      return r.rows;
    }
    case 'cell_leaders': {
      // House Fellowship & Cell Leaders
      const r = await query(
        `SELECT DISTINCT m.id, m.email, m.phone, m.first_name, m.last_name
         FROM members m
         JOIN fellowship_cells fc ON (fc.leader_member_id = m.id OR fc.assistant_leader_member_id = m.id) AND fc.is_active = true
         WHERE m.church_id = $1 AND m.membership_status = 'active'`,
        [churchId]
      );
      return r.rows;
    }
    case 'workers': {
      // Church Workforce / Active Servants
      const r = await query(
        `SELECT DISTINCT m.id, m.email, m.phone, m.first_name, m.last_name
         FROM members m
         LEFT JOIN member_departments md ON md.member_id = m.id AND md.is_active = true
         WHERE m.church_id = $1 AND m.membership_status = 'active'
           AND (
             m.is_worker = true
             OR LOWER(COALESCE(m.designation, '')) IN ('worker', 'hod', 'pastor', 'minister', 'director', 'elder')
             OR md.id IS NOT NULL
             OR m.worker_role IS NOT NULL
           )`,
        [churchId]
      );
      return r.rows;
    }
    case 'designation': {
      // By specific designation passed in filter
      if (!f.designation) return [];
      const des = String(f.designation).toLowerCase().trim();
      const r = await query(
        `SELECT DISTINCT m.id, m.email, m.phone, m.first_name, m.last_name
         FROM members m
         LEFT JOIN users u ON u.member_id = m.id
         WHERE m.church_id = $1 AND m.membership_status = 'active'
           AND (
             LOWER(COALESCE(m.designation, '')) = $2
             OR LOWER(COALESCE(u.role, '')) = $2
             OR m.leadership_title ILIKE '%' || $2 || '%'
           )`,
        [churchId, des]
      );
      return r.rows;
    }
    case 'department': {
      if (!f.departmentId) return [];
      if (f.leadersOnly) {
        // Only HOD and leaders of this specific department
        const r = await query(
          `SELECT DISTINCT m.id, m.email, m.phone, m.first_name, m.last_name
           FROM members m
           JOIN member_departments md ON md.member_id = m.id AND md.is_active = true
           LEFT JOIN departments d ON d.id = md.department_id
           WHERE m.church_id = $1 AND m.membership_status = 'active' AND md.department_id = $2
             AND (
               d.head_member_id = m.id
               OR md.role IN ('leader', 'coordinator', 'head', 'assistant')
               OR LOWER(COALESCE(m.designation, '')) = 'hod'
             )`,
          [churchId, f.departmentId]
        );
        return r.rows;
      }
      const r = await query(
        `SELECT m.id, m.email, m.phone, m.first_name, m.last_name, m.email_marketing_consent
         FROM members m
         JOIN member_departments md ON md.member_id=m.id AND md.is_active=true
         WHERE m.church_id=$1 AND m.membership_status='active' AND md.department_id=$2`,
        [churchId, f.departmentId]
      );
      return r.rows;
    }
    case 'group': {
      if (!f.groupId) return [];
      const r = await query(
        `SELECT m.id, m.email, m.phone, m.first_name, m.last_name, m.email_marketing_consent
         FROM members m
         JOIN member_groups mg ON mg.member_id=m.id
         WHERE m.church_id=$1 AND m.membership_status='active' AND mg.group_id=$2`,
        [churchId, f.groupId]
      );
      return r.rows;
    }
    case 'branch': {
      if (!f.branchId) return [];
      const r = await query(
        `SELECT id, email, phone, first_name, last_name, email_marketing_consent FROM members
         WHERE church_id=$1 AND membership_status='active' AND branch_id=$2`,
        [churchId, f.branchId]
      );
      return r.rows;
    }
    case 'birthday': {
      const md = (f.date && /^\d{4}-\d{2}-\d{2}$/.test(f.date)) ? f.date.slice(5, 10) : today;
      const r = await query(
        `SELECT id, email, phone, first_name, last_name, email_marketing_consent FROM members
         WHERE church_id=$1 AND membership_status='active'
           AND date_of_birth IS NOT NULL
           AND to_char(date_of_birth, 'MM-DD') = $2`,
        [churchId, md]
      );
      return r.rows;
    }
    case 'anniversary': {
      const md = (f.date && /^\d{4}-\d{2}-\d{2}$/.test(f.date)) ? f.date.slice(5, 10) : today;
      const r = await query(
        `SELECT id, email, phone, first_name, last_name, email_marketing_consent FROM members
         WHERE church_id=$1 AND membership_status='active'
           AND wedding_anniversary_date IS NOT NULL
           AND to_char(wedding_anniversary_date, 'MM-DD') = $2`,
        [churchId, md]
      );
      return r.rows;
    }
    case 'all':
    case 'members':
    default: {
      const r = await query(
        `SELECT id, email, phone, first_name, last_name, email_marketing_consent FROM members
         WHERE church_id=$1 AND membership_status='active'`,
        [churchId]
      );
      return r.rows;
    }
  }
};

const getEligibleEmailRecipients = async (churchId, recipients) => {
  const policy = await getEmailRecipientPolicy(churchId, recipients);
  return recipients.filter((recipient) => canEmailRecipient(recipient, policy));
};

const sendCommunication = async (req, res) => {
  const { id } = req.params;
  try {
    const { rows } = await query('SELECT * FROM communications WHERE id = $1 AND church_id = $2', [id, req.churchId]);
    const communication = rows[0];
    if (!communication) return res.status(404).json({ success: false, message: 'Not found' });
    if (!['draft', 'scheduled', 'failed'].includes(communication.status)) {
      return res.status(409).json({ success: false, message: 'This message is already queued or being delivered' });
    }

    const recipients = await resolveAudience(req.churchId, communication.audience, communication.audience_filter || {});
    let reachable = recipients.filter((recipient) => {
      if (communication.channel === 'email') return Boolean(recipient.email);
      if (['sms', 'whatsapp'].includes(communication.channel)) return Boolean(recipient.phone);
      return Boolean(recipient.id);
    });
    if (communication.channel === 'email') reachable = await getEligibleEmailRecipients(req.churchId, reachable);
    if (reachable.length === 0) return res.status(400).json({ success: false, message: communication.channel === 'email'
      ? 'No recipients with email permission and a reachable address matched the selected audience'
      : 'No recipients with a reachable address matched the selected audience' });

    await query(
      `UPDATE communication_deliveries SET status = 'queued', error = NULL, provider = NULL,
       provider_message_id = NULL, provider_status = NULL, updated_at = NOW()
       WHERE church_id = $1 AND communication_id = $2 AND status = 'failed'`, [req.churchId, id]
    );
    const queued = await query(
      `UPDATE communications SET status = 'queued', total_count = $3, failed_count = 0, last_error = NULL,
       delivery_attempt = delivery_attempt + 1, updated_at = NOW()
       WHERE id = $1 AND church_id = $2 AND status IN ('draft','scheduled','failed') RETURNING delivery_attempt`,
      [id, req.churchId, reachable.length]
    );
    if (!queued.rows[0]) return res.status(409).json({ success: false, message: 'This message is already queued or being delivered' });

    try {
      const job = await enqueueCommunication(id, req.churchId, queued.rows[0].delivery_attempt);
      return res.status(202).json({
        success: true,
        data: { id, status: 'queued', totalCount: reachable.length, jobId: job.id },
        message: `Message queued for ${reachable.length} recipients`,
      });
    } catch (queueError) {
      await query(
        `UPDATE communications SET status = 'failed', last_error = $3, updated_at = NOW()
         WHERE id = $1 AND church_id = $2`, [id, req.churchId, String(queueError.message || 'Queue unavailable').slice(0, 500)]
      );
      logger.error('Failed to enqueue communication', { id, error: queueError.message });
      return res.status(503).json({ success: false, message: 'Message could not be queued. Please try again.' });
    }
  } catch (err) {
    logger.error('sendCommunication failed', { id, error: err.message });
    return res.status(500).json({ success: false, message: 'Failed to queue message' });
  }
};

const getCommunicationDeliveries = async (req, res) => {
  const { id } = req.params;
  try {
    const exists = await query('SELECT id FROM communications WHERE id = $1 AND church_id = $2', [id, req.churchId]);
    if (!exists.rows[0]) return res.status(404).json({ success: false, message: 'Not found' });
    const { rows } = await query(
      `SELECT d.recipient_id,
              COALESCE(NULLIF(TRIM(COALESCE(m.first_name, '') || ' ' || COALESCE(m.last_name, '')), ''),
                       NULLIF(TRIM(COALESCE(ft.first_name, '') || ' ' || COALESCE(ft.last_name, '')), ''),
                       'Recipient') AS recipient_name,
              d.status, d.provider, d.error, d.sent_at, d.updated_at
       FROM communication_deliveries d
       LEFT JOIN members m ON m.id = d.recipient_id AND m.church_id = d.church_id
       LEFT JOIN first_timers ft ON ft.id = d.recipient_id AND ft.church_id = d.church_id
       WHERE d.communication_id = $1 AND d.church_id = $2
       ORDER BY d.created_at`, [id, req.churchId]
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    logger.error('getCommunicationDeliveries failed', { id, error: err.message });
    return res.status(500).json({ success: false, message: 'Failed to load delivery results' });
  }
};
const deleteCommunication = async (req, res) => {
  const { id } = req.params;
  try {
    await query('DELETE FROM communications WHERE id=$1 AND church_id=$2 AND status=$3', [id, req.churchId, 'draft']);
    return res.json({ success: true, message: 'Draft deleted' });
  } catch (err) { return res.status(500).json({ success: false, message: 'Server error' }); }
};

const getCommStats = async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT COUNT(*) as total, COUNT(*) FILTER (WHERE status='sent') as sent,
       COUNT(*) FILTER (WHERE status='draft') as drafts,
       COALESCE(SUM(sent_count),0) as total_recipients
       FROM communications WHERE church_id=$1`, [req.churchId]
    );
    return res.json({ success: true, data: rows[0] });
  } catch (err) { return res.status(500).json({ success: false, message: 'Server error' }); }
};

module.exports = { getCommunications, createCommunication, sendCommunication, getCommunicationDeliveries, deleteCommunication, getCommStats, resolveAudience, getEligibleEmailRecipients };
