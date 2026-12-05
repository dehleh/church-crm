const { query } = require('../config/database');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const fs = require('fs');
const storageService = require('../services/storageService');
const logger = require('../config/logger');
const { notifyStaffRoles, FACILITY_ALERT_ROLES } = require('../services/staffAlertService');

const PROFILE_FIELDS = [
  'phone', 'phone_alt', 'address', 'city', 'state', 'country',
  'occupation', 'employer', 'marital_status', 'wedding_anniversary_date',
  'num_children', 'next_of_kin_name', 'next_of_kin_phone', 'next_of_kin_relationship',
];

// GET /api/me/profile
const getProfile = async (req, res) => {
  const m = req.member;
  return res.json({
    success: true,
    data: {
      id: m.id,
      memberNumber: m.member_number,
      firstName: m.first_name,
      lastName: m.last_name,
      middleName: m.middle_name,
      email: m.email,
      phone: m.phone,
      phoneAlt: m.phone_alt,
      dateOfBirth: m.date_of_birth,
      gender: m.gender,
      maritalStatus: m.marital_status,
      weddingAnniversaryDate: m.wedding_anniversary_date,
      numChildren: m.num_children,
      address: m.address,
      city: m.city,
      state: m.state,
      country: m.country,
      occupation: m.occupation,
      employer: m.employer,
      profilePhotoUrl: m.profile_photo_url,
      nextOfKinName: m.next_of_kin_name,
      nextOfKinPhone: m.next_of_kin_phone,
      nextOfKinRelationship: m.next_of_kin_relationship,
      churchName: m.church_name,
      churchSlug: m.church_slug,
      churchLogoUrl: m.church_logo_url,
      churchBannerUrl: m.church_banner_url,
      churchTagline: m.church_tagline,
      churchSettings: m.church_settings || {},
      joinDate: m.join_date,
    },
  });
};

// PATCH /api/me/profile
const updateProfile = async (req, res) => {
  const updates = {};
  Object.entries(req.body || {}).forEach(([k, v]) => {
    const snake = k.replace(/[A-Z]/g, l => `_${l.toLowerCase()}`);
    if (PROFILE_FIELDS.includes(snake)) {
      updates[snake] = v === '' ? null : v;
    }
  });
  const fields = Object.keys(updates);
  if (!fields.length) return res.status(400).json({ success: false, message: 'No editable fields provided' });
  const setClause = fields.map((f, i) => `${f} = $${i + 2}`).join(', ');
  const values = fields.map(f => updates[f]);
  try {
    await query(`UPDATE members SET ${setClause}, updated_at = NOW() WHERE id = $1`, [req.member.id, ...values]);
    return res.json({ success: true });
  } catch (err) {
    logger.error('member updateProfile failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/me/giving
const getGiving = async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT t.id, t.amount, t.transaction_date, t.description, t.payment_method, t.reference,
              gc.name as category
       FROM transactions t
       LEFT JOIN giving_categories gc ON gc.id = t.category_id
       WHERE t.church_id = $1 AND t.member_id = $2 AND t.transaction_type = 'income'
       ORDER BY t.transaction_date DESC, t.created_at DESC
       LIMIT 200`,
      [req.churchId, req.member.id]
    );
    const totalRes = await query(
      `SELECT COALESCE(SUM(amount), 0) as total,
              COALESCE(SUM(CASE WHEN transaction_date >= date_trunc('year', CURRENT_DATE) THEN amount ELSE 0 END), 0) as ytd
       FROM transactions WHERE church_id = $1 AND member_id = $2 AND transaction_type = 'income'`,
      [req.churchId, req.member.id]
    );
    const vaRes = await query(
      `SELECT * FROM member_virtual_accounts WHERE church_id = $1 AND member_id = $2 AND is_active = true`,
      [req.churchId, req.member.id]
    );
    return res.json({
      success: true,
      data: {
        items: rows,
        totals: totalRes.rows[0],
        virtualAccount: vaRes.rows[0] || null,
      },
    });
  } catch (err) {
    logger.error('member getGiving failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/me/giving/virtual-account
const getMyVirtualAccount = async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT * FROM member_virtual_accounts WHERE church_id = $1 AND member_id = $2 AND is_active = true`,
      [req.churchId, req.member.id]
    );
    return res.json({ success: true, data: rows[0] || null });
  } catch (err) {
    logger.error('getMyVirtualAccount failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// POST /api/me/giving/virtual-account
const generateMyVirtualAccount = async (req, res) => {
  try {
    const churchRes = await query(`SELECT name, payment_settings FROM churches WHERE id = $1`, [req.churchId]);
    const church = churchRes.rows[0] || {};
    const paymentService = require('../services/paymentService');
    const account = await paymentService.assignDedicatedVirtualAccount({
      churchId: req.churchId,
      member: req.member,
      churchName: church.name,
      churchSettings: church.payment_settings,
    });
    return res.json({ success: true, data: account });
  } catch (err) {
    logger.error('generateMyVirtualAccount failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Failed to generate virtual account' });
  }
};


// GET /api/me/events
const getEvents = async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT id, title, description, event_type, start_datetime, end_datetime,
              location, is_online, online_link
       FROM events
       WHERE church_id = $1 AND start_datetime >= NOW() - INTERVAL '1 day'
         AND status IN ('upcoming', 'ongoing')
       ORDER BY start_datetime ASC
       LIMIT 30`,
      [req.churchId]
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// POST /api/me/prayer-requests
const submitPrayerRequest = async (req, res) => {
  const { request, category } = req.body;
  if (!request || !request.trim()) {
    return res.status(400).json({ success: false, message: 'Prayer request is required' });
  }
  try {
    const m = req.member;
    const reqId = uuidv4();
    await query(
      `INSERT INTO prayer_requests (id, church_id, branch_id, member_id, requester_name, request, category, is_anonymous)
       VALUES ($1,$2,$3,$4,$5,$6,$7,false)`,
      [
        reqId, req.churchId, m.branch_id || null, m.id,
        `${m.first_name} ${m.last_name}`,
        request.trim().slice(0, 2000),
        category || 'others',
      ]
    );

    // Send instant confirmation push to member's phone
    pushNotificationService.sendPushToMember(m.id, {
      title: '🙏 Prayer Request Received',
      body: `Hello ${m.first_name}, your prayer request has been recorded. Our pastoral and intercession team is standing with you in prayer!`,
      icon: '/logo.png',
      badge: '/favicon.png',
      tag: `prayer-${reqId}`,
    }).catch(() => {});

    return res.json({ success: true, message: 'Prayer request submitted' });
  } catch (err) {
    logger.error('member submitPrayerRequest failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/me/home — quick dashboard stats
const getHome = async (req, res) => {
  try {
    const [giveRes, evtRes, deptRes, grpRes, prayerRes, churchRes, devRes, discRes, annRes, bdayRes, annivRes, mediaRes, pastoralRes] = await Promise.all([
      query(
        `SELECT COALESCE(SUM(amount), 0) as ytd, COUNT(*) as count
         FROM transactions
         WHERE church_id = $1 AND member_id = $2 AND transaction_type = 'income'
           AND transaction_date >= date_trunc('year', CURRENT_DATE)`,
        [req.churchId, req.member.id]
      ),
      query(
        `SELECT id, title, start_datetime, location, banner_url, is_online, online_link, event_type FROM events
         WHERE church_id = $1 AND start_datetime >= NOW()
           AND status IN ('upcoming','ongoing')
         ORDER BY start_datetime ASC LIMIT 4`,
        [req.churchId]
      ),
      query(
        `SELECT d.id, d.name, md.role FROM member_departments md
         JOIN departments d ON d.id = md.department_id
         WHERE md.member_id = $1 AND md.is_active = true AND d.is_active = true`,
        [req.member.id]
      ),
      query(
        `SELECT g.id, g.name, mg.role FROM member_groups mg
         JOIN groups g ON g.id = mg.group_id
         WHERE mg.member_id = $1 AND mg.is_active = true AND g.is_active = true`,
        [req.member.id]
      ),
      query(
        `SELECT COUNT(*)::int as open FROM prayer_requests
         WHERE member_id = $1 AND status IN ('open','praying')`,
        [req.member.id]
      ),
      query(
        `SELECT name, tagline, banner_url, logo_url, mission, vision, pastors, website, phone, email, currency, payment_settings, settings
         FROM churches WHERE id = $1`,
        [req.churchId]
      ),
      query(
        `SELECT id, date, title, theme_scripture, scripture_text, content, confession, prayer_point, author
         FROM daily_devotionals
         WHERE church_id = $1 AND (date = CURRENT_DATE OR date <= CURRENT_DATE) AND is_published = true
         ORDER BY (date = CURRENT_DATE) DESC, date DESC LIMIT 1`,
        [req.churchId]
      ),
      query(
        `SELECT c.id, c.title, c.category, c.level, e.progress_percent, e.status, e.certificate_code,
          COUNT(DISTINCT l.id)::int as total_lessons
         FROM discipleship_enrollments e
         JOIN discipleship_courses c ON c.id = e.course_id
         LEFT JOIN discipleship_lessons l ON l.course_id = c.id
         WHERE e.member_id = $1 AND e.church_id = $2
         GROUP BY c.id, c.title, c.category, c.level, e.progress_percent, e.status, e.certificate_code
         ORDER BY e.updated_at DESC LIMIT 3`,
        [req.member.id, req.churchId]
      ),
      query(
        `SELECT id, title, body, channel, audience, sent_at, created_at
         FROM communications
         WHERE church_id = $1 AND (status = 'sent' OR status = 'scheduled')
           AND (audience = 'all' OR audience = 'members' OR audience IS NULL)
         ORDER BY COALESCE(sent_at, created_at) DESC LIMIT 3`,
        [req.churchId]
      ),
      query(
        `SELECT id, first_name, last_name, profile_photo_url, date_of_birth,
                EXTRACT(DAY FROM date_of_birth)::int as birth_day,
                EXTRACT(MONTH FROM date_of_birth)::int as birth_month,
                (
                  MAKE_DATE(
                    CASE 
                      WHEN (EXTRACT(MONTH FROM date_of_birth) < EXTRACT(MONTH FROM CURRENT_DATE))
                        OR (EXTRACT(MONTH FROM date_of_birth) = EXTRACT(MONTH FROM CURRENT_DATE) AND EXTRACT(DAY FROM date_of_birth) < EXTRACT(DAY FROM CURRENT_DATE))
                      THEN EXTRACT(YEAR FROM CURRENT_DATE)::int + 1
                      ELSE EXTRACT(YEAR FROM CURRENT_DATE)::int
                    END,
                    EXTRACT(MONTH FROM date_of_birth)::int,
                    CASE 
                      WHEN EXTRACT(MONTH FROM date_of_birth) = 2 AND EXTRACT(DAY FROM date_of_birth) = 29 THEN 28
                      ELSE EXTRACT(DAY FROM date_of_birth)::int
                    END
                  ) - CURRENT_DATE
                )::int as days_until,
                (EXTRACT(MONTH FROM date_of_birth) = EXTRACT(MONTH FROM CURRENT_DATE) AND EXTRACT(DAY FROM date_of_birth) = EXTRACT(DAY FROM CURRENT_DATE)) as is_today
         FROM members
         WHERE church_id = $1 AND date_of_birth IS NOT NULL AND membership_status = 'active'
         ORDER BY days_until ASC LIMIT 6`,
        [req.churchId]
      ),
      query(
        `SELECT id, first_name, last_name, profile_photo_url, wedding_anniversary_date,
                EXTRACT(DAY FROM wedding_anniversary_date)::int as anniv_day,
                EXTRACT(MONTH FROM wedding_anniversary_date)::int as anniv_month,
                EXTRACT(YEAR FROM wedding_anniversary_date)::int as anniv_year,
                (
                  MAKE_DATE(
                    CASE 
                      WHEN (EXTRACT(MONTH FROM wedding_anniversary_date) < EXTRACT(MONTH FROM CURRENT_DATE))
                        OR (EXTRACT(MONTH FROM wedding_anniversary_date) = EXTRACT(MONTH FROM CURRENT_DATE) AND EXTRACT(DAY FROM wedding_anniversary_date) < EXTRACT(DAY FROM CURRENT_DATE))
                      THEN EXTRACT(YEAR FROM CURRENT_DATE)::int + 1
                      ELSE EXTRACT(YEAR FROM CURRENT_DATE)::int
                    END,
                    EXTRACT(MONTH FROM wedding_anniversary_date)::int,
                    CASE 
                      WHEN EXTRACT(MONTH FROM wedding_anniversary_date) = 2 AND EXTRACT(DAY FROM wedding_anniversary_date) = 29 THEN 28
                      ELSE EXTRACT(DAY FROM wedding_anniversary_date)::int
                    END
                  ) - CURRENT_DATE
                )::int as days_until,
                (EXTRACT(MONTH FROM wedding_anniversary_date) = EXTRACT(MONTH FROM CURRENT_DATE) AND EXTRACT(DAY FROM wedding_anniversary_date) = EXTRACT(DAY FROM CURRENT_DATE)) as is_today
         FROM members
         WHERE church_id = $1 AND wedding_anniversary_date IS NOT NULL AND membership_status = 'active' AND marital_status = 'married'
         ORDER BY days_until ASC LIMIT 6`,
        [req.churchId]
      ),
      query(
        `SELECT id, title, media_type, file_url, thumbnail_url, duration_seconds, minister_name, series_name, created_at
         FROM media_items
         WHERE church_id = $1 AND is_published = true
         ORDER BY created_at DESC LIMIT 3`,
        [req.churchId]
      ),
      query(
        `SELECT id, pastor_name, title, meeting_time, venue, urgency, notes, status, acknowledged_at, created_at
         FROM pastoral_appointments
         WHERE church_id = $1 AND member_id = $2 AND status IN ('pending', 'acknowledged')
         ORDER BY CASE WHEN status = 'pending' THEN 1 ELSE 2 END, meeting_time ASC LIMIT 5`,
        [req.churchId, req.member.id]
      ).catch(() => ({ rows: [] }))
    ]);
    const chRow = churchRes.rows[0] || {};
    const chPay = chRow.payment_settings || {};
    const chBankDetails = chRow.settings?.bank_details || chPay.bankDetails || chPay.bank_details || null;
    const chBankAccounts = Array.isArray(chPay.bankAccounts) && chPay.bankAccounts.length > 0
      ? chPay.bankAccounts
      : (chBankDetails ? [{ currency: chRow.currency || 'NGN', ...chBankDetails }] : []);

    return res.json({
      success: true,
      data: {
        church: {
          ...chRow,
          bankAccounts: chBankAccounts,
        },
        givingYtd: giveRes.rows[0],
        upcomingEvents: evtRes.rows,
        departments: deptRes.rows,
        groups: grpRes.rows,
        openPrayers: prayerRes.rows[0]?.open || 0,
        todayDevotional: devRes.rows[0] || null,
        activeCourses: discRes.rows,
        announcements: annRes.rows,
        upcomingBirthdays: bdayRes.rows,
        upcomingAnniversaries: annivRes.rows,
        recentMedia: mediaRes.rows,
        pastoralNotices: pastoralRes.rows || [],
      },
    });
  } catch (err) {
    logger.error('getHome error:', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// POST /api/me/avatar (multipart "avatar")
const uploadAvatar = async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, message: 'No file uploaded' });
  try {
    let url;
    if (storageService.isS3Configured) {
      const fileBuffer = req.file.buffer || fs.readFileSync(req.file.path);
      const uploaded = await storageService.uploadFile({
        buffer: fileBuffer,
        filename: req.file.originalname || req.file.filename,
        mimetype: req.file.mimetype,
        folder: 'avatars',
      });
      url = uploaded.url;
      if (req.file.path && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
    } else {
      url = `/uploads/avatars/${req.file.filename}`;
    }

    // Clean up previous avatar if it exists
    if (req.member.profile_photo_url) {
      storageService.deleteFile(req.member.profile_photo_url).catch(() => {});
    }

    await query('UPDATE members SET profile_photo_url = $1, updated_at = NOW() WHERE id = $2', [url, req.member.id]);
    return res.json({ success: true, data: { profilePhotoUrl: url } });
  } catch (err) {
    logger.error('member uploadAvatar failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/me/affiliations — departments + groups
const getAffiliations = async (req, res) => {
  try {
    const [deptRes, grpRes] = await Promise.all([
      query(
        `SELECT d.id, d.name, d.description, d.category, d.meeting_schedule, md.role, md.joined_at
         FROM member_departments md
         JOIN departments d ON d.id = md.department_id
         WHERE md.member_id = $1 AND md.is_active = true AND d.is_active = true
         ORDER BY d.name`,
        [req.member.id]
      ),
      query(
        `SELECT g.id, g.name, g.description, g.purpose, g.meeting_schedule, mg.role, mg.joined_at
         FROM member_groups mg
         JOIN groups g ON g.id = mg.group_id
         WHERE mg.member_id = $1 AND mg.is_active = true AND g.is_active = true
         ORDER BY g.name`,
        [req.member.id]
      ),
    ]);
    return res.json({ success: true, data: { departments: deptRes.rows, groups: grpRes.rows } });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/me/prayer-requests — list mine
const listMyPrayerRequests = async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT id, request, category, status, response_notes, created_at, updated_at
       FROM prayer_requests WHERE member_id = $1
       ORDER BY created_at DESC LIMIT 50`,
      [req.member.id]
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/me/welfare/packages
const listWelfarePackages = async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT id, name, description, package_type FROM welfare_packages
       WHERE church_id = $1 AND is_active = true ORDER BY name`,
      [req.churchId]
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// POST /api/me/welfare/applications  Body: { packageId, reason, amountRequested? }
const submitWelfareRequest = async (req, res) => {
  const { packageId, reason, amountRequested } = req.body;
  if (!packageId || !reason || !reason.trim()) {
    return res.status(400).json({ success: false, message: 'Package and reason are required' });
  }
  try {
    const m = req.member;
    await query(
      `INSERT INTO welfare_applications
        (id, church_id, package_id, member_id, applicant_name, reason, amount_requested, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'pending')`,
      [
        uuidv4(), req.churchId, packageId, m.id,
        `${m.first_name} ${m.last_name}`,
        reason.trim().slice(0, 2000),
        amountRequested ? Number(amountRequested) : null,
      ]
    );
    return res.json({ success: true, message: 'Welfare request submitted' });
  } catch (err) {
    logger.error('member submitWelfareRequest failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/me/welfare/applications
const listMyWelfareApplications = async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT wa.id, wa.reason, wa.status, wa.amount_requested, wa.amount_approved,
              wa.created_at, wa.reviewed_at, wp.name as package_name, wp.package_type
       FROM welfare_applications wa
       JOIN welfare_packages wp ON wp.id = wa.package_id
       WHERE wa.member_id = $1
       ORDER BY wa.created_at DESC LIMIT 50`,
      [req.member.id]
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// POST /api/me/counseling  Body: { sessionType, notes, preferredDate? }
const submitCounselingRequest = async (req, res) => {
  const { sessionType, notes, preferredDate } = req.body;
  if (!notes || !notes.trim()) {
    return res.status(400).json({ success: false, message: 'Please describe what you need counsel about' });
  }
  try {
    const m = req.member;
    await query(
      `INSERT INTO counseling_sessions
        (id, church_id, branch_id, member_id, requester_name, session_type, status, scheduled_at, notes, is_confidential)
       VALUES ($1,$2,$3,$4,$5,$6,'pending',$7,$8,true)`,
      [
        uuidv4(), req.churchId, m.branch_id || null, m.id,
        `${m.first_name} ${m.last_name}`,
        sessionType || 'general',
        preferredDate ? new Date(preferredDate) : null,
        notes.trim().slice(0, 2000),
      ]
    );
    return res.json({ success: true, message: 'Counseling request submitted' });
  } catch (err) {
    logger.error('member submitCounselingRequest failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/me/counseling
const listMyCounselingSessions = async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT id, session_type, status, scheduled_at, completed_at, notes, created_at
       FROM counseling_sessions WHERE member_id = $1
       ORDER BY created_at DESC LIMIT 50`,
      [req.member.id]
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/me/fellowship
const getMyFellowship = async (req, res) => {
  try {
    const memberId = req.member.id;
    const churchId = req.churchId;

    // Get church fellowship terminology
    const churchRes = await query('SELECT settings FROM churches WHERE id = $1', [churchId]);
    const terms = churchRes.rows[0]?.settings?.fellowship || {
      systemName: 'House Fellowship',
      singularTerm: 'Fellowship Center',
      pluralTerm: 'Fellowship Centers',
      zoneTerm: 'Zone',
    };

    // Check if member is enrolled in a fellowship center
    const { rows: membership } = await query(
      `SELECT fm.role as member_role, fm.joined_at,
              fc.id, fc.name, fc.code, fc.host_name, fc.host_phone, fc.host_address,
              fc.landmark, fc.city, fc.state, fc.meeting_day, fc.meeting_time,
              fc.meeting_frequency, fc.target_audience, fc.max_capacity,
              fc.meeting_type, fc.meeting_link,
              fz.name as zone_name,
              lm.first_name || ' ' || lm.last_name as leader_name,
              lm.phone as leader_phone,
              lm.email as leader_email,
              alm.first_name || ' ' || alm.last_name as assistant_leader_name,
              alm.phone as assistant_leader_phone
       FROM fellowship_members fm
       JOIN fellowship_centers fc ON fc.id = fm.center_id
       LEFT JOIN fellowship_zones fz ON fz.id = fc.zone_id
       LEFT JOIN members lm ON lm.id = fc.leader_member_id
       LEFT JOIN members alm ON alm.id = fc.assistant_leader_member_id
       WHERE fm.member_id = $1 AND fm.church_id = $2 AND fm.status = 'active'`,
      [memberId, churchId]
    );

    if (!membership[0]) {
      // Check pending join request
      const { rows: pendingReq } = await query(
        `SELECT jr.*, fc.name as center_name, fc.host_address
         FROM fellowship_join_requests jr
         JOIN fellowship_centers fc ON fc.id = jr.center_id
         WHERE jr.member_id = $1 AND jr.church_id = $2 AND jr.status = 'pending'`,
        [memberId, churchId]
      );

      return res.json({
        success: true,
        data: {
          enrolled: false,
          terms,
          pendingRequest: pendingReq[0] || null,
        }
      });
    }

    const center = membership[0];

    // Fetch fellow members of this center
    const { rows: members } = await query(
      `SELECT m.id, m.first_name, m.last_name, m.profile_photo_url, m.phone,
              fm.role as fellowship_role
       FROM fellowship_members fm
       JOIN members m ON m.id = fm.member_id
       WHERE fm.center_id = $1 AND fm.church_id = $2 AND fm.status = 'active'
       ORDER BY CASE WHEN fm.role = 'leader' THEN 1 WHEN fm.role = 'assistant_leader' THEN 2 ELSE 3 END, m.first_name`,
      [center.id, churchId]
    );

    // Fetch recent reports if leader
    const isLeader = ['leader', 'assistant_leader', 'host'].includes(center.member_role);
    let recentReports = [];
    if (isLeader) {
      const { rows: rpts } = await query(
        `SELECT * FROM fellowship_meeting_reports
         WHERE center_id = $1 AND church_id = $2
         ORDER BY meeting_date DESC LIMIT 5`,
        [center.id, churchId]
      );
      recentReports = rpts;
    }

    return res.json({
      success: true,
      data: {
        enrolled: true,
        terms,
        center,
        members,
        isLeader,
        recentReports,
      }
    });
  } catch (err) {
    logger.error('getMyFellowship failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/me/fellowship/browse
const browseNearbyFellowships = async (req, res) => {
  try {
    const memberId = req.member.id;
    const churchId = req.churchId;

    // Get member's address
    const { rows: memRows } = await query('SELECT address, city, state FROM members WHERE id = $1', [memberId]);
    const mem = memRows[0] || {};
    const memAddress = `${mem.address || ''} ${mem.city || ''}`.toLowerCase();

    // Fetch active centers
    const { rows: centers } = await query(
      `SELECT fc.id, fc.name, fc.code, fc.host_address, fc.landmark, fc.city,
              fc.meeting_day, fc.meeting_time, fc.meeting_frequency, fc.target_audience,
              fc.max_capacity, fc.meeting_type, fc.meeting_link,
              fz.name as zone_name, fz.target_areas,
              lm.first_name || ' ' || lm.last_name as leader_name,
              lm.phone as leader_phone,
              (SELECT COUNT(*) FROM fellowship_members fm WHERE fm.center_id = fc.id AND fm.status = 'active') as member_count
       FROM fellowship_centers fc
       LEFT JOIN fellowship_zones fz ON fz.id = fc.zone_id
       LEFT JOIN members lm ON lm.id = fc.leader_member_id
       WHERE fc.church_id = $1 AND fc.status != 'inactive'
       ORDER BY fc.name`,
      [churchId]
    );

    // Simple proximity scoring
    const extractTokens = (str) =>
      (str || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)
        .filter(w => w.length > 2 && !['the', 'and', 'near', 'street', 'road', 'close'].includes(w));

    const memTokens = extractTokens(memAddress);

    const scored = centers.map(c => {
      let score = 0;
      const reasons = [];
      const cTokens = extractTokens(`${c.name} ${c.host_address} ${c.landmark || ''} ${c.city || ''}`);

      memTokens.forEach(t => {
        if (cTokens.includes(t)) {
          score += 15;
          if (!reasons.includes(`Area match: "${t}"`)) reasons.push(`Area match: "${t}"`);
        }
      });

      if (c.target_areas && Array.isArray(c.target_areas)) {
        c.target_areas.forEach(area => {
          if (memAddress.includes(area.toLowerCase())) {
            score += 25;
            reasons.push(`Designated area: "${area}"`);
          }
        });
      }

      if (mem.city && c.city && mem.city.toLowerCase() === c.city.toLowerCase()) {
        score += 10;
        reasons.push(`Same city: ${c.city}`);
      }

      return {
        ...c,
        matchScore: Math.min(100, score),
        matchReasons: reasons.slice(0, 2),
        isFull: c.member_count >= (c.max_capacity || 15),
      };
    });

    scored.sort((a, b) => b.matchScore - a.matchScore);

    return res.json({ success: true, data: scored });
  } catch (err) {
    logger.error('browseNearbyFellowships failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// POST /api/me/fellowship/join
const submitFellowshipJoinRequest = async (req, res) => {
  const { centerId, note } = req.body;
  if (!centerId) return res.status(400).json({ success: false, message: 'centerId is required' });

  try {
    const memberId = req.member.id;
    const churchId = req.churchId;

    // Check if already in this center or has pending request
    const existing = await query(
      'SELECT id, status FROM fellowship_join_requests WHERE center_id = $1 AND member_id = $2',
      [centerId, memberId]
    );

    if (existing.rows[0] && existing.rows[0].status === 'pending') {
      return res.status(409).json({ success: false, message: 'You already have a pending join request for this fellowship center' });
    }

    const { rows } = await query(
      `INSERT INTO fellowship_join_requests (id, church_id, center_id, member_id, request_note, status)
       VALUES ($1, $2, $3, $4, $5, 'pending')
       RETURNING *`,
      [uuidv4(), churchId, centerId, memberId, note || null]
    );

    return res.status(201).json({ success: true, data: rows[0], message: 'Join request submitted. The fellowship leader will be in touch.' });
  } catch (err) {
    logger.error('submitFellowshipJoinRequest failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// POST /api/me/fellowship/reports (Leader weekly submission from portal)
const submitMemberCellReport = async (req, res) => {
  const {
    meetingDate, topic, facilitator,
    attendanceMen = 0, attendanceWomen = 0, attendanceChildren = 0, attendanceFirstTimers = 0,
    offeringAmount = 0, testimonies, prayerRequests, careNotes
  } = req.body;

  try {
    const memberId = req.member.id;
    const churchId = req.churchId;

    // Check if member is a leader of their cell
    const { rows: memCell } = await query(
      `SELECT center_id, role FROM fellowship_members
       WHERE member_id = $1 AND church_id = $2 AND status = 'active'
         AND role IN ('leader', 'assistant_leader', 'host')`,
      [memberId, churchId]
    );

    if (!memCell[0]) {
      return res.status(403).json({ success: false, message: 'Only fellowship leaders can submit meeting reports' });
    }

    const centerId = memCell[0].center_id;
    const men = parseInt(attendanceMen, 10) || 0;
    const women = parseInt(attendanceWomen, 10) || 0;
    const children = parseInt(attendanceChildren, 10) || 0;
    const firstTimers = parseInt(attendanceFirstTimers, 10) || 0;
    const total = men + women + children + firstTimers;
    const offering = parseFloat(offeringAmount) || 0;

    const { rows } = await query(
      `INSERT INTO fellowship_meeting_reports (
        id, church_id, center_id, meeting_date, topic, facilitator,
        attendance_men, attendance_women, attendance_children, attendance_first_timers,
        total_attendance, offering_amount, testimonies, prayer_requests, care_notes,
        submitted_by_member_id
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
      RETURNING *`,
      [
        uuidv4(), churchId, centerId, meetingDate, topic || null, facilitator || null,
        men, women, children, firstTimers, total, offering,
        testimonies || null, prayerRequests || null, careNotes || null,
        memberId
      ]
    );

    return res.status(201).json({ success: true, data: rows[0], message: 'Fellowship meeting report submitted!' });
  } catch (err) {
    logger.error('submitMemberCellReport failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ── DAILY DEVOTIONALS FOR MEMBERS ───────────────────────────

// GET /api/me/devotionals/today
const getTodayDevotional = async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT d.*
       FROM daily_devotionals d
       WHERE d.church_id = $1 AND d.date = CURRENT_DATE AND d.is_published = true
       LIMIT 1`,
      [req.churchId]
    );

    // If no devotional for today, fetch the most recent published one
    if (!rows[0]) {
      const { rows: fallback } = await query(
        `SELECT d.* FROM daily_devotionals d
         WHERE d.church_id = $1 AND d.is_published = true
         ORDER BY d.date DESC LIMIT 1`,
        [req.churchId]
      );
      return res.json({ success: true, data: fallback[0] || null });
    }

    return res.json({ success: true, data: rows[0] });
  } catch (err) {
    logger.error('getTodayDevotional error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/me/devotionals
const listDevotionals = async (req, res) => {
  const { month, year, limit = 31 } = req.query;
  try {
    let conditions = ['d.church_id = $1', 'd.is_published = true'];
    let params = [req.churchId];
    let idx = 2;

    if (month) {
      conditions.push(`EXTRACT(MONTH FROM d.date) = $${idx++}`);
      params.push(parseInt(month));
    }
    if (year) {
      conditions.push(`EXTRACT(YEAR FROM d.date) = $${idx++}`);
      params.push(parseInt(year));
    }

    const { rows } = await query(
      `SELECT d.id, d.date, d.title, d.theme_scripture, d.author, d.created_at
       FROM daily_devotionals d
       WHERE ${conditions.join(' AND ')}
       ORDER BY d.date DESC
       LIMIT $${idx}`,
      [...params, parseInt(limit)]
    );

    return res.json({ success: true, data: rows });
  } catch (err) {
    logger.error('listDevotionals error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/me/devotionals/:date
const getDevotionalByDate = async (req, res) => {
  const { date } = req.params;
  try {
    const { rows } = await query(
      `SELECT d.* FROM daily_devotionals d
       WHERE d.church_id = $1 AND d.date = $2 AND d.is_published = true
       LIMIT 1`,
      [req.churchId, date]
    );
    if (!rows[0]) return res.status(404).json({ success: false, message: 'Devotional not found' });
    return res.json({ success: true, data: rows[0] });
  } catch (err) {
    logger.error('getDevotionalByDate error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ── DISCIPLESHIP TRAINING FOR MEMBERS ────────────────────────

// GET /api/me/discipleship/courses
const listMyDiscipleshipCourses = async (req, res) => {
  try {
    // 1. All published courses for this church
    const { rows: courses } = await query(
      `SELECT c.*,
        COUNT(DISTINCT l.id)::int as lesson_count,
        e.id as enrollment_id,
        e.status as enrollment_status,
        e.progress_percent,
        e.enrolled_at,
        e.completed_at,
        e.certificate_code
       FROM discipleship_courses c
       LEFT JOIN discipleship_lessons l ON l.course_id = c.id
       LEFT JOIN discipleship_enrollments e ON e.course_id = c.id AND e.member_id = $2
       WHERE c.church_id = $1 AND c.is_published = true
       GROUP BY c.id, e.id, e.status, e.progress_percent, e.enrolled_at, e.completed_at, e.certificate_code
       ORDER BY e.status IS NOT NULL DESC, c.created_at DESC`,
      [req.churchId, req.member.id]
    );

    return res.json({ success: true, data: courses });
  } catch (err) {
    logger.error('listMyDiscipleshipCourses error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/me/discipleship/courses/:id
const getMyDiscipleshipCourseDetails = async (req, res) => {
  const { id } = req.params;
  try {
    const { rows: courseRows } = await query(
      `SELECT c.*,
        e.id as enrollment_id,
        e.status as enrollment_status,
        e.progress_percent,
        e.enrolled_at,
        e.completed_at,
        e.certificate_code
       FROM discipleship_courses c
       LEFT JOIN discipleship_enrollments e ON e.course_id = c.id AND e.member_id = $2
       WHERE c.id = $1 AND c.church_id = $3 AND c.is_published = true`,
      [id, req.member.id, req.churchId]
    );

    if (!courseRows[0]) {
      return res.status(404).json({ success: false, message: 'Course not found' });
    }

    const enrollmentId = courseRows[0].enrollment_id;

    const { rows: lessons } = await query(
      `SELECT l.*,
        COALESCE(p.is_completed, false) as is_completed,
        p.completed_at,
        p.reflection_notes
       FROM discipleship_lessons l
       LEFT JOIN discipleship_lesson_progress p ON p.lesson_id = l.id AND p.member_id = $2
       WHERE l.course_id = $1 AND l.church_id = $3
       ORDER BY l.order_num ASC, l.created_at ASC`,
      [id, req.member.id, req.churchId]
    );

    return res.json({
      success: true,
      data: {
        ...courseRows[0],
        lessons
      }
    });
  } catch (err) {
    logger.error('getMyDiscipleshipCourseDetails error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// POST /api/me/discipleship/courses/:id/enroll
const enrollInDiscipleshipCourse = async (req, res) => {
  const { id } = req.params;
  try {
    const { rows } = await query(
      `INSERT INTO discipleship_enrollments (
        church_id, course_id, member_id, status, progress_percent
      ) VALUES ($1, $2, $3, 'in_progress', 0)
      ON CONFLICT (course_id, member_id) DO UPDATE SET
        status = 'in_progress',
        updated_at = NOW()
      RETURNING *`,
      [req.churchId, id, req.member.id]
    );

    return res.status(201).json({
      success: true,
      data: rows[0],
      message: 'Enrolled in discipleship course successfully!'
    });
  } catch (err) {
    logger.error('enrollInDiscipleshipCourse error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// POST /api/me/discipleship/lessons/:lessonId/complete
const completeLessonProgress = async (req, res) => {
  const { lessonId } = req.params;
  const { reflectionNotes } = req.body;

  try {
    // 1. Find lesson and course
    const { rows: lessonRows } = await query(
      `SELECT l.*, c.id as course_id
       FROM discipleship_lessons l
       JOIN discipleship_courses c ON c.id = l.course_id
       WHERE l.id = $1 AND l.church_id = $2`,
      [lessonId, req.churchId]
    );

    if (!lessonRows[0]) return res.status(404).json({ success: false, message: 'Lesson not found' });
    const courseId = lessonRows[0].course_id;

    // 2. Ensure member is enrolled
    let { rows: enrollRows } = await query(
      `SELECT * FROM discipleship_enrollments WHERE course_id = $1 AND member_id = $2`,
      [courseId, req.member.id]
    );

    let enrollmentId;
    if (!enrollRows[0]) {
      const { rows: newEnroll } = await query(
        `INSERT INTO discipleship_enrollments (church_id, course_id, member_id, status, progress_percent)
         VALUES ($1, $2, $3, 'in_progress', 0) RETURNING *`,
        [req.churchId, courseId, req.member.id]
      );
      enrollmentId = newEnroll[0].id;
    } else {
      enrollmentId = enrollRows[0].id;
    }

    // 3. Mark lesson completed
    await query(
      `INSERT INTO discipleship_lesson_progress (
        church_id, enrollment_id, lesson_id, member_id, is_completed, reflection_notes, completed_at
      ) VALUES ($1, $2, $3, $4, true, $5, NOW())
      ON CONFLICT (enrollment_id, lesson_id) DO UPDATE SET
        is_completed = true,
        reflection_notes = COALESCE($5, discipleship_lesson_progress.reflection_notes),
        completed_at = NOW()`,
      [req.churchId, enrollmentId, lessonId, req.member.id, reflectionNotes || null]
    );

    // 4. Calculate total progress percent
    const { rows: totalLessons } = await query(
      `SELECT COUNT(*)::int as total FROM discipleship_lessons WHERE course_id = $1`,
      [courseId]
    );
    const { rows: completedLessons } = await query(
      `SELECT COUNT(*)::int as completed FROM discipleship_lesson_progress
       WHERE enrollment_id = $1 AND is_completed = true`,
      [enrollmentId]
    );

    const total = totalLessons[0].total || 1;
    const completed = completedLessons[0].completed || 0;
    const percent = Math.min(100, Math.round((completed / total) * 100));
    const isFinished = percent === 100;

    let certCode = null;
    if (isFinished) {
      certCode = `CERT-DISC-${Math.floor(100000 + Math.random() * 900000)}`;
    }

    await query(
      `UPDATE discipleship_enrollments SET
        progress_percent = $1,
        status = CASE WHEN $1 = 100 THEN 'completed' ELSE 'in_progress' END,
        completed_at = CASE WHEN $1 = 100 THEN NOW() ELSE completed_at END,
        certificate_code = COALESCE($2, certificate_code),
        updated_at = NOW()
       WHERE id = $3`,
      [percent, certCode, enrollmentId]
    );

    return res.json({
      success: true,
      data: {
        progressPercent: percent,
        isCompleted: isFinished,
        certificateCode: certCode
      },
      message: isFinished ? '🎉 Congratulations! You have completed this discipleship course!' : 'Lesson marked as complete!'
    });
  } catch (err) {
    logger.error('completeLessonProgress error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/me/export — GDPR / NDPR compliant member data export
const exportMemberData = async (req, res) => {
  try {
    const memberId = req.member.id;

    const [memberRes, attendanceRes, givingRes, prayerRes, courseRes] = await Promise.all([
      query('SELECT * FROM members WHERE id = $1', [memberId]),
      query(
        `SELECT a.*, e.title as event_title, e.event_date
         FROM attendance a
         JOIN events e ON e.id = a.event_id
         WHERE a.member_id = $1
         ORDER BY e.event_date DESC`,
        [memberId]
      ),
      query(
        'SELECT * FROM online_giving_transactions WHERE member_id = $1 ORDER BY created_at DESC',
        [memberId]
      ),
      query(
        'SELECT id, title, request, status, created_at FROM prayer_requests WHERE member_id = $1 ORDER BY created_at DESC',
        [memberId]
      ),
      query(
        `SELECT de.*, dc.title as course_title
         FROM discipleship_enrollments de
         JOIN discipleship_courses dc ON dc.id = de.course_id
         WHERE de.member_id = $1`,
        [memberId]
      ),
    ]);

    const archive = {
      exportedAt: new Date().toISOString(),
      member: memberRes.rows[0],
      attendance: attendanceRes.rows,
      onlineGiving: givingRes.rows,
      prayerRequests: prayerRes.rows,
      discipleshipEnrollments: courseRes.rows,
    };

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="member-archive-${memberId}.json"`);
    return res.json({ success: true, data: archive });
  } catch (err) {
    logger.error('exportMemberData error:', { error: err.message });
    return res.status(500).json({ success: false, message: 'Data export failed' });
  }
};

// GET /api/me/birthdays — birthdays & wedding anniversaries of church members
const getBirthdays = async (req, res) => {
  try {
    const [bdayRes, annivRes] = await Promise.all([
      query(
        `SELECT id, first_name, last_name, profile_photo_url, date_of_birth,
                'birthday' as celebration_type,
                EXTRACT(DAY FROM date_of_birth)::int as birth_day,
                EXTRACT(MONTH FROM date_of_birth)::int as birth_month,
                (
                  MAKE_DATE(
                    CASE 
                      WHEN (EXTRACT(MONTH FROM date_of_birth) < EXTRACT(MONTH FROM CURRENT_DATE))
                        OR (EXTRACT(MONTH FROM date_of_birth) = EXTRACT(MONTH FROM CURRENT_DATE) AND EXTRACT(DAY FROM date_of_birth) < EXTRACT(DAY FROM CURRENT_DATE))
                      THEN EXTRACT(YEAR FROM CURRENT_DATE)::int + 1
                      ELSE EXTRACT(YEAR FROM CURRENT_DATE)::int
                    END,
                    EXTRACT(MONTH FROM date_of_birth)::int,
                    CASE 
                      WHEN EXTRACT(MONTH FROM date_of_birth) = 2 AND EXTRACT(DAY FROM date_of_birth) = 29 THEN 28
                      ELSE EXTRACT(DAY FROM date_of_birth)::int
                    END
                  ) - CURRENT_DATE
                )::int as days_until,
                (EXTRACT(MONTH FROM date_of_birth) = EXTRACT(MONTH FROM CURRENT_DATE) AND EXTRACT(DAY FROM date_of_birth) = EXTRACT(DAY FROM CURRENT_DATE)) as is_today
         FROM members
         WHERE church_id = $1 AND date_of_birth IS NOT NULL AND membership_status = 'active'
         ORDER BY days_until ASC
         LIMIT 60`,
        [req.churchId]
      ),
      query(
        `SELECT id, first_name, last_name, profile_photo_url, wedding_anniversary_date,
                'anniversary' as celebration_type,
                EXTRACT(DAY FROM wedding_anniversary_date)::int as anniv_day,
                EXTRACT(MONTH FROM wedding_anniversary_date)::int as anniv_month,
                EXTRACT(YEAR FROM wedding_anniversary_date)::int as anniv_year,
                (
                  MAKE_DATE(
                    CASE 
                      WHEN (EXTRACT(MONTH FROM wedding_anniversary_date) < EXTRACT(MONTH FROM CURRENT_DATE))
                        OR (EXTRACT(MONTH FROM wedding_anniversary_date) = EXTRACT(MONTH FROM CURRENT_DATE) AND EXTRACT(DAY FROM wedding_anniversary_date) < EXTRACT(DAY FROM CURRENT_DATE))
                      THEN EXTRACT(YEAR FROM CURRENT_DATE)::int + 1
                      ELSE EXTRACT(YEAR FROM CURRENT_DATE)::int
                    END,
                    EXTRACT(MONTH FROM wedding_anniversary_date)::int,
                    CASE 
                      WHEN EXTRACT(MONTH FROM wedding_anniversary_date) = 2 AND EXTRACT(DAY FROM wedding_anniversary_date) = 29 THEN 28
                      ELSE EXTRACT(DAY FROM wedding_anniversary_date)::int
                    END
                  ) - CURRENT_DATE
                )::int as days_until,
                (EXTRACT(MONTH FROM wedding_anniversary_date) = EXTRACT(MONTH FROM CURRENT_DATE) AND EXTRACT(DAY FROM wedding_anniversary_date) = EXTRACT(DAY FROM CURRENT_DATE)) as is_today
         FROM members
         WHERE church_id = $1 AND wedding_anniversary_date IS NOT NULL AND membership_status = 'active' AND marital_status = 'married'
         ORDER BY days_until ASC
         LIMIT 60`,
        [req.churchId]
      ),
    ]);

    return res.json({
      success: true,
      data: bdayRes.rows,
      birthdays: bdayRes.rows,
      anniversaries: annivRes.rows,
    });
  } catch (err) {
    logger.error('member getBirthdays failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/me/announcements — church announcements & broadcast messages
const getAnnouncements = async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT id, title, body, channel, audience, sent_at, created_at
       FROM communications
       WHERE church_id = $1 AND (status = 'sent' OR status = 'scheduled')
         AND (audience = 'all' OR audience = 'members' OR audience IS NULL)
       ORDER BY COALESCE(sent_at, created_at) DESC
       LIMIT 50`,
      [req.churchId]
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    logger.error('member getAnnouncements failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/me/media — access to published sermons, audio, videos
const getMediaItems = async (req, res) => {
  const { type, search } = req.query;
  try {
    let conditions = ['mi.church_id = $1', 'mi.is_published = true'];
    let params = [req.churchId];
    let idx = 2;
    if (type) { conditions.push(`mi.media_type = $${idx++}`); params.push(type); }
    if (search) {
      conditions.push(`(mi.title ILIKE $${idx} OR mi.minister_name ILIKE $${idx} OR mi.series_name ILIKE $${idx})`);
      params.push(`%${search}%`); idx++;
    }
    const where = conditions.join(' AND ');
    const { rows } = await query(
      `SELECT mi.*
       FROM media_items mi
       WHERE ${where}
       ORDER BY mi.created_at DESC
       LIMIT 60`,
      params
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    logger.error('member getMediaItems failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/me/media/:id
const getMediaItem = async (req, res) => {
  const { id } = req.params;
  try {
    const { rows } = await query(
      `SELECT mi.* FROM media_items mi WHERE mi.id = $1 AND mi.church_id = $2 AND mi.is_published = true`,
      [id, req.churchId]
    );
    if (!rows[0]) return res.status(404).json({ success: false, message: 'Media not found' });
    return res.json({ success: true, data: rows[0] });
  } catch (err) {
    logger.error('member getMediaItem failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/me/giving/options — categories for offering, projects, events, campaigns
const getGivingOptions = async (req, res) => {
  try {
    const [catRes, churchRes, evtRes, campRes] = await Promise.all([
      query('SELECT id, name, description FROM giving_categories WHERE church_id = $1 ORDER BY name ASC', [req.churchId]),
      query('SELECT currency, settings, payment_settings FROM churches WHERE id = $1', [req.churchId]),
      query("SELECT id, title, start_datetime FROM events WHERE church_id = $1 AND status IN ('upcoming', 'ongoing') ORDER BY start_datetime ASC LIMIT 10", [req.churchId]),
      query(
        `SELECT
          c.id, c.title, c.slug, c.type, c.description, c.scripture_text,
          c.target_amount, c.currency, c.banner_url, c.end_date, c.is_featured,
          COALESCE((
            SELECT SUM(t.amount) FROM transactions t
            WHERE t.campaign_id = c.id AND t.transaction_type = 'income' AND t.status = 'completed'
          ), 0) + COALESCE((
            SELECT SUM(og.amount) FROM online_giving_transactions og
            WHERE og.campaign_id = c.id AND og.status = 'successful'
          ), 0) AS amount_raised
         FROM giving_campaigns c
         WHERE c.church_id = $1 AND c.status = 'active' AND c.allow_member_portal = true
         ORDER BY c.is_featured DESC, c.created_at DESC`,
        [req.churchId]
      ).catch(() => ({ rows: [] }))
    ]);
    const church = churchRes.rows[0];
    const settings = church?.settings || {};
    const paySettings = church?.payment_settings || {};
    const legacyBank = settings.bank_details || paySettings.bankDetails || paySettings.bank_details || null;
    const bankAccounts = Array.isArray(paySettings.bankAccounts) && paySettings.bankAccounts.length > 0
      ? paySettings.bankAccounts
      : (settings.bank_accounts || settings.bankAccounts || (legacyBank ? [{ currency: church?.currency || 'NGN', ...legacyBank }] : []));

    const formattedCampaigns = (campRes?.rows || []).map(c => {
      const target = Number(c.target_amount || 0);
      const raised = Number(c.amount_raised || 0);
      return {
        ...c,
        target_amount: target,
        amount_raised: raised,
        progress_percent: target > 0 ? Math.min(100, Math.round((raised / target) * 100)) : 0,
      };
    });

    return res.json({
      success: true,
      data: {
        categories: catRes.rows,
        events: evtRes.rows,
        campaigns: formattedCampaigns,
        currency: church?.currency || 'NGN',
        bankAccounts,
        hasPaystack: Boolean(paySettings.paystackPublicKey || paySettings.paystackSecretKey || process.env.PAYSTACK_SECRET_KEY || true),
        hasFlutterwave: Boolean(paySettings.flutterwavePublicKey || paySettings.flutterwaveSecretKey || process.env.FLUTTERWAVE_SECRET_KEY || true),
        paystackPublicKey: paySettings.paystackPublicKey || process.env.PAYSTACK_PUBLIC_KEY || '',
        flutterwavePublicKey: paySettings.flutterwavePublicKey || process.env.FLUTTERWAVE_PUBLIC_KEY || '',
      }
    });
  } catch (err) {
    logger.error('member getGivingOptions failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// POST /api/me/giving/initiate — give for offering, projects, events, campaigns
const initiatePortalGiving = async (req, res) => {
  const { amount, currency = 'NGN', categoryId, campaignId, purpose, eventId, paymentMethod = 'paystack', gateway, notes, reference: clientRef } = req.body;
  if (!amount || Number(amount) <= 0) {
    return res.status(400).json({ success: false, message: 'Valid amount is required' });
  }
  try {
    const member = req.member;
    const ref = clientRef || `GIV-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const desc = purpose ? `${purpose}${notes ? ` - ${notes}` : ''}` : `Giving contribution (${member.first_name} ${member.last_name})`;

    const { rows } = await query(
      `INSERT INTO transactions (
         id, church_id, member_id, category_id, campaign_id, event_id, transaction_type,
         amount, payment_method, reference, description, status, transaction_date
       ) VALUES ($1, $2, $3, $4, $5, $6, 'income', $7, $8, $9, $10, 'completed', CURRENT_DATE)
       RETURNING *`,
      [
        uuidv4(),
        req.churchId,
        member.id,
        categoryId || null,
        campaignId || null,
        eventId || null,
        Number(amount),
        paymentMethod,
        ref,
        desc
      ]
    );

    try {
      await query(
        `INSERT INTO online_giving_transactions (
           id, church_id, member_id, amount, currency, category_id,
           giving_type, gateway, reference, status, donor_name, donor_email, donor_phone
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'success', $10, $11, $12)
         ON CONFLICT (reference) DO NOTHING`,
        [
          uuidv4(), req.churchId, member.id, Number(amount), currency || 'NGN', categoryId || null,
          purpose || 'offering', gateway || (paymentMethod === 'transfer' ? 'transfer' : 'online'), ref,
          `${member.first_name} ${member.last_name}`, member.email, member.phone
        ]
      );
    } catch {}

    return res.json({
      success: true,
      message: 'Giving recorded successfully! Thank you for supporting God’s work.',
      data: rows[0]
    });
  } catch (err) {
    logger.error('member initiatePortalGiving failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Failed to record giving' });
  }
};

// ── Web Push & Notification Preferences ─────────────────────────
const pushNotificationService = require('../services/pushNotificationService');

// GET /api/me/push/vapid-key
const getPushVapidKey = async (req, res) => {
  try {
    const key = pushNotificationService.getPublicKey();
    return res.json({ success: true, data: { publicKey: key } });
  } catch (err) {
    logger.error('getPushVapidKey failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Failed to retrieve VAPID key' });
  }
};

// POST /api/me/push/subscribe
const subscribePush = async (req, res) => {
  const { subscription } = req.body;
  const userAgent = req.headers['user-agent'] || '';

  try {
    if (!subscription || !subscription.endpoint) {
      return res.status(400).json({ success: false, message: 'Valid subscription object is required' });
    }

    const sub = await pushNotificationService.subscribe({
      churchId: req.churchId,
      memberId: req.member.id,
      subscription,
      userAgent,
    });

    return res.json({ success: true, message: 'Phone push notifications enabled successfully', data: sub });
  } catch (err) {
    logger.error('subscribePush failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Failed to register push subscription' });
  }
};

// POST /api/me/push/unsubscribe
const unsubscribePush = async (req, res) => {
  const { endpoint } = req.body;
  try {
    if (endpoint) {
      await pushNotificationService.unsubscribe({ endpoint });
    } else {
      await query(`DELETE FROM member_push_subscriptions WHERE member_id = $1`, [req.member.id]);
    }
    return res.json({ success: true, message: 'Phone notifications disabled' });
  } catch (err) {
    logger.error('unsubscribePush failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Failed to unsubscribe' });
  }
};

// GET /api/me/notifications/preferences
const getNotificationPreferences = async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT * FROM member_notification_preferences WHERE church_id = $1 AND member_id = $2`,
      [req.churchId, req.member.id]
    );

    const prefs = rows[0] || {
      push_enabled: true,
      email_enabled: true,
      whatsapp_enabled: true,
      notify_devotionals: true,
      notify_prayers: true,
      notify_announcements: true,
      notify_events: true,
      notify_giving: true,
    };

    const subRes = await query(
      `SELECT COUNT(*) as device_count FROM member_push_subscriptions WHERE church_id = $1 AND member_id = $2`,
      [req.churchId, req.member.id]
    );

    return res.json({
      success: true,
      data: {
        preferences: prefs,
        registeredDevices: parseInt(subRes.rows[0]?.device_count || 0),
      },
    });
  } catch (err) {
    logger.error('getNotificationPreferences failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// PUT /api/me/notifications/preferences
const updateNotificationPreferences = async (req, res) => {
  const {
    push_enabled,
    email_enabled,
    whatsapp_enabled,
    notify_devotionals,
    notify_prayers,
    notify_announcements,
    notify_events,
    notify_giving,
  } = req.body;

  try {
    const { rows } = await query(
      `INSERT INTO member_notification_preferences (
        church_id, member_id, push_enabled, email_enabled, whatsapp_enabled,
        notify_devotionals, notify_prayers, notify_announcements, notify_events, notify_giving, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
      ON CONFLICT (church_id, member_id)
      DO UPDATE SET
        push_enabled = COALESCE(EXCLUDED.push_enabled, member_notification_preferences.push_enabled),
        email_enabled = COALESCE(EXCLUDED.email_enabled, member_notification_preferences.email_enabled),
        whatsapp_enabled = COALESCE(EXCLUDED.whatsapp_enabled, member_notification_preferences.whatsapp_enabled),
        notify_devotionals = COALESCE(EXCLUDED.notify_devotionals, member_notification_preferences.notify_devotionals),
        notify_prayers = COALESCE(EXCLUDED.notify_prayers, member_notification_preferences.notify_prayers),
        notify_announcements = COALESCE(EXCLUDED.notify_announcements, member_notification_preferences.notify_announcements),
        notify_events = COALESCE(EXCLUDED.notify_events, member_notification_preferences.notify_events),
        notify_giving = COALESCE(EXCLUDED.notify_giving, member_notification_preferences.notify_giving),
        updated_at = NOW()
      RETURNING *`,
      [
        req.churchId, req.member.id,
        push_enabled ?? true, email_enabled ?? true, whatsapp_enabled ?? true,
        notify_devotionals ?? true, notify_prayers ?? true, notify_announcements ?? true,
        notify_events ?? true, notify_giving ?? true,
      ]
    );

    return res.json({ success: true, message: 'Notification preferences updated', data: rows[0] });
  } catch (err) {
    logger.error('updateNotificationPreferences failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Failed to update preferences' });
  }
};

// POST /api/me/push/test
const sendTestPush = async (req, res) => {
  try {
    const churchRes = await query(`SELECT name, slug FROM churches WHERE id = $1`, [req.churchId]);
    const church = churchRes.rows[0] || {};

    const payload = {
      title: `🔔 ${church.name || 'ChurchOS'} Test Pop-Up`,
      body: `Hello ${req.member.first_name}! Your phone is successfully configured to receive instant devotionals, prayers & church updates.`,
      icon: '/logo.png',
      badge: '/favicon.png',
      url: `/portal/${church.slug || ''}/home`,
      tag: 'test-popup',
    };

    const result = await pushNotificationService.sendPushToMember(req.member.id, payload);
    return res.json({ success: true, message: 'Test notification dispatched to your phone', data: result });
  } catch (err) {
    logger.error('sendTestPush failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Failed to send test notification' });
  }
};

// ── Department Pre-Service Checklists for Unit Members ───────────────────

// GET /api/me/departments/:departmentId/checklists/active
const getActiveDepartmentChecklist = async (req, res) => {
  const { departmentId } = req.params;
  try {
    // 1. Verify member belongs to this department
    const { rows: membership } = await query(
      `SELECT * FROM member_departments
       WHERE member_id = $1 AND department_id = $2 AND is_active = true AND church_id = $3`,
      [req.member.id, departmentId, req.churchId]
    );
    if (!membership[0]) {
      return res.status(403).json({ success: false, message: 'You are not assigned to this department' });
    }

    // 2. Fetch the upcoming or most recent checklist
    const { rows: clRows } = await query(
      `SELECT cl.*, d.name as department_name, d.category as department_category
       FROM department_service_checklists cl
       JOIN departments d ON d.id = cl.department_id
       WHERE cl.department_id = $1 AND cl.church_id = $2
         AND cl.service_date >= CURRENT_DATE - INTERVAL '1 day'
       ORDER BY cl.service_date ASC
       LIMIT 1`,
      [departmentId, req.churchId]
    );

    if (!clRows[0]) {
      return res.json({ success: true, data: null, message: 'No upcoming pre-service checklist found for this unit' });
    }

    const cl = clRows[0];

    // 3. Fetch checklist items
    const { rows: itemRows } = await query(
      `SELECT ci.*,
              m.first_name as assignee_first_name, m.last_name as assignee_last_name,
              cb.first_name || ' ' || cb.last_name as completed_by_member_name
       FROM department_checklist_items ci
       LEFT JOIN members m ON m.id = ci.assigned_member_id
       LEFT JOIN members cb ON cb.id = ci.completed_by_member_id
       WHERE ci.checklist_id = $1
       ORDER BY ci.sort_order ASC, ci.created_at ASC`,
      [cl.id]
    );

    const items = itemRows.map(i => ({
      ...i,
      is_assigned_to_me: i.assigned_member_id === req.member.id,
    }));

    const total = items.length;
    const completed = items.filter(i => i.is_completed).length;

    return res.json({
      success: true,
      data: {
        ...cl,
        total_items: total,
        completed_items: completed,
        progress_pct: total > 0 ? Math.round((completed / total) * 100) : 0,
        items,
      }
    });
  } catch (err) {
    logger.error('getActiveDepartmentChecklist error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error loading active checklist' });
  }
};

// POST /api/me/checklists/items/:itemId/toggle
const toggleChecklistItemMember = async (req, res) => {
  const { itemId } = req.params;
  try {
    const { rows: existing } = await query(
      `SELECT ci.*, cl.church_id
       FROM department_checklist_items ci
       JOIN department_service_checklists cl ON cl.id = ci.checklist_id
       WHERE ci.id = $1 AND cl.church_id = $2`,
      [itemId, req.churchId]
    );
    if (!existing[0]) return res.status(404).json({ success: false, message: 'Item not found' });

    const newCompleted = !existing[0].is_completed;
    const completedAt = newCompleted ? new Date().toISOString() : null;
    const completedBy = newCompleted ? req.member.id : null;

    const { rows: updated } = await query(
      `UPDATE department_checklist_items SET
        is_completed = $1,
        completed_at = $2,
        completed_by_member_id = $3,
        updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [newCompleted, completedAt, completedBy, itemId]
    );

    return res.json({
      success: true,
      data: updated[0],
      message: newCompleted ? 'Task marked as prepared & ready!' : 'Task marked as pending',
    });
  } catch (err) {
    logger.error('toggleChecklistItemMember error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error updating task' });
  }
};

// GET /api/me/testimonies
const listMyTestimonies = async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT id, title, content, category, testimony_date, photo_url, status,
              is_anonymous, scheduled_service_date, created_at,
              CASE WHEN is_anonymous THEN 'Anonymous Member' ELSE submitter_name END AS submitter_name,
              (member_id = $2) AS is_mine
       FROM testimonies
       WHERE church_id = $1
         AND (member_id = $2 OR status IN ('approved_for_service', 'approved_online', 'shared_in_service'))
       ORDER BY created_at DESC
       LIMIT 60`,
      [req.churchId, req.member.id]
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    logger.error('listMyTestimonies error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error loading testimonies' });
  }
};

// POST /api/me/testimonies
const submitMyTestimony = async (req, res) => {
  const { title, content, category = 'breakthrough', isAnonymous = false, testimonyDate, photoUrl } = req.body;
  if (!title || !title.trim() || !content || !content.trim()) {
    return res.status(400).json({ success: false, message: 'Title and testimony content are required' });
  }

  const m = req.member;
  const fullName = isAnonymous ? 'Anonymous Member' : `${m.first_name} ${m.last_name}`.trim();

  try {
    const { rows } = await query(
      `INSERT INTO testimonies (
        id, church_id, branch_id, member_id, submitter_name, submitter_phone,
        submitter_email, is_anonymous, title, content, category,
        testimony_date, photo_url, status
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'pending_review')
      RETURNING *`,
      [
        uuidv4(),
        req.churchId,
        m.branch_id || null,
        m.id,
        fullName,
        isAnonymous ? null : (m.phone || null),
        isAnonymous ? null : (m.email || null),
        Boolean(isAnonymous),
        title.trim(),
        content.trim(),
        category || 'breakthrough',
        testimonyDate || new Date().toISOString().split('T')[0],
        photoUrl || null,
      ]
    );
    notifyStaffRoles({
      churchId: req.churchId,
      branchId: m.branch_id || null,
      type: 'testimony_submitted',
      title: `New Testimony Awaiting Approval: ${title.trim()}`,
      message: `${fullName} submitted a testimony for service review.`,
      entityType: 'testimony',
      entityId: rows[0]?.id,
      actionUrl: '/testimonies',
    }).catch(() => {});

    return res.status(201).json({
      success: true,
      data: rows[0],
      message: 'Praise report submitted! It is awaiting pastoral review for sharing.',
    });
  } catch (err) {
    logger.error('submitMyTestimony error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error submitting testimony' });
  }
};

// GET /api/me/facility-incidents
const listMyFacilityIncidents = async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT id, facility_location, issue_type, severity, title, description,
              photo_url, status, action_taken, resolved_at, created_at
       FROM facility_incidents
       WHERE church_id = $1 AND reporter_member_id = $2
       ORDER BY created_at DESC
       LIMIT 40`,
      [req.churchId, req.member.id]
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    logger.error('listMyFacilityIncidents error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error loading incident reports' });
  }
};

// POST /api/me/facility-incidents
const submitFacilityIncident = async (req, res) => {
  const {
    facilityLocation, issueType = 'damage', severity = 'medium',
    title, description, photoUrl, isAnonymous = false
  } = req.body;

  if (!facilityLocation || !facilityLocation.trim() || !title || !title.trim() || !description || !description.trim()) {
    return res.status(400).json({
      success: false,
      message: 'Facility location, title, and description are required',
    });
  }

  const m = req.member;
  const anon = Boolean(isAnonymous);
  const reporterName = anon ? 'Anonymous Church Member' : `${m.first_name} ${m.last_name}`.trim();

  try {
    const { rows } = await query(
      `INSERT INTO facility_incidents (
        id, church_id, branch_id, facility_location, issue_type, severity,
        title, description, photo_url, is_anonymous,
        reporter_name, reporter_phone, reporter_member_id, status
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'reported')
      RETURNING *`,
      [
        uuidv4(),
        req.churchId,
        m.branch_id || null,
        facilityLocation.trim(),
        issueType || 'damage',
        severity || 'medium',
        title.trim(),
        description.trim(),
        photoUrl || null,
        anon,
        reporterName,
        anon ? null : (m.phone || null),
        anon ? null : m.id,
      ]
    );
    notifyStaffRoles({
      churchId: req.churchId,
      branchId: m.branch_id || null,
      roles: FACILITY_ALERT_ROLES,
      type: 'facility_incident_reported',
      title: `🚨 Facility Issue Reported: ${title.trim()}`,
      message: `${reporterName} reported a ${(severity || 'medium').toUpperCase()} severity issue at ${facilityLocation.trim()}.`,
      entityType: 'facility_incident',
      entityId: rows[0]?.id,
      actionUrl: '/assets',
    }).catch(() => {});

    return res.status(201).json({
      success: true,
      data: rows[0],
      message: 'Facility issue reported! Our facilities & operations team has been alerted.',
    });
  } catch (err) {
    logger.error('submitFacilityIncident error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error reporting facility issue' });
  }
};

// POST /api/me/upload-photo (multipart "photo")
const uploadPortalPhoto = async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, message: 'No image file uploaded' });
  try {
    let url;
    if (storageService.isS3Configured) {
      const fileBuffer = req.file.buffer || fs.readFileSync(req.file.path);
      const uploaded = await storageService.uploadFile({
        buffer: fileBuffer,
        filename: req.file.originalname || req.file.filename,
        mimetype: req.file.mimetype,
        folder: 'media',
      });
      url = uploaded.url;
      if (req.file.path && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
    } else {
      url = `/uploads/media/${req.file.filename}`;
    }
    return res.json({ success: true, url, data: { url } });
  } catch (err) {
    logger.error('uploadPortalPhoto error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Failed to upload photo' });
  }
};

module.exports = {
  getProfile,
  updateProfile,
  getGiving,
  getEvents,
  submitPrayerRequest,
  listMyPrayerRequests,
  getHome,
  uploadAvatar,
  getAffiliations,
  listWelfarePackages,
  submitWelfareRequest,
  listMyWelfareApplications,
  submitCounselingRequest,
  listMyCounselingSessions,
  getMyFellowship,
  browseNearbyFellowships,
  submitFellowshipJoinRequest,
  submitMemberCellReport,
  getTodayDevotional,
  listDevotionals,
  getDevotionalByDate,
  listMyDiscipleshipCourses,
  getMyDiscipleshipCourseDetails,
  enrollInDiscipleshipCourse,
  completeLessonProgress,
  exportMemberData,
  getBirthdays,
  getAnnouncements,
  getMediaItems,
  getMediaItem,
  getGivingOptions,
  initiatePortalGiving,
  getMyVirtualAccount,
  generateMyVirtualAccount,
  getPushVapidKey,
  subscribePush,
  unsubscribePush,
  getNotificationPreferences,
  updateNotificationPreferences,
  sendTestPush,
  getActiveDepartmentChecklist,
  toggleChecklistItemMember,
  listMyTestimonies,
  submitMyTestimony,
  listMyFacilityIncidents,
  submitFacilityIncident,
  uploadPortalPhoto,
};



