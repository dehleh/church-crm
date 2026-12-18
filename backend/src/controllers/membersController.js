const { query } = require('../config/database');
const { v4: uuidv4 } = require('uuid');
const logger = require('../config/logger');
const { createMemberRecord } = require('../services/intakeService');
const paymentService = require('../services/paymentService');
const { resolveWriteBranchId, applyBranchFilter } = require('../utils/branchScope');

const normalizeHouseholdChildrenCounts = async (churchId, members) => {
  const familyIds = [...new Set(members
    .filter((member) => member.family_role !== 'child')
    .map((member) => member.family_id || member.id))];
  if (!familyIds.length) return members;

  const householdChildren = await query(
    `SELECT family_id,
            COUNT(*) FILTER (WHERE date_of_birth IS NULL OR date_of_birth > CURRENT_DATE - INTERVAL '13 years')::int AS children_count,
            COUNT(*) FILTER (WHERE date_of_birth IS NOT NULL AND date_of_birth <= CURRENT_DATE - INTERVAL '13 years')::int AS teenagers_count
     FROM members
     WHERE church_id = $1 AND family_id = ANY($2::uuid[]) AND family_role = 'child'
     GROUP BY family_id`,
    [churchId, familyIds]
  );
  const countsByFamily = new Map(householdChildren.rows.map((family) => [family.family_id, family]));
  return members.map((member) => {
    if (member.family_role === 'child') return member;
    const counts = countsByFamily.get(member.family_id || member.id);
    if (!counts) return member;
    return {
      ...member,
      children_count: counts.children_count,
      teenagers_count: counts.teenagers_count,
      has_children: counts.children_count + counts.teenagers_count > 0,
    };
  });
};

// GET /api/members
const getMembers = async (req, res) => {
  const { page = 1, limit = 20, search, status, branchId, departmentId, isWorker, hasChildren, cellId, birthdayMonth, designation } = req.query;
  const offset = (page - 1) * limit;
  const churchId = req.churchId;

  try {
    let conditions = ['m.church_id = $1'];
    let params = [churchId];
    let idx = 2;

    if (search) {
      conditions.push(`(m.first_name ILIKE $${idx} OR m.last_name ILIKE $${idx} OR m.email ILIKE $${idx} OR m.phone ILIKE $${idx} OR m.member_number ILIKE $${idx} OR fc.name ILIKE $${idx} OR m.leadership_title ILIKE $${idx})`);
      params.push(`%${search}%`); idx++;
    }
    if (status) { conditions.push(`m.membership_status = $${idx}`); params.push(status); idx++; }
    if (req.branchId) {
      idx = applyBranchFilter(req, 'm.branch_id', conditions, params, idx);
    } else if (branchId) {
      conditions.push(`m.branch_id = $${idx}`); params.push(branchId); idx++;
    }
    if (cellId) { conditions.push(`m.fellowship_cell_id = $${idx}`); params.push(cellId); idx++; }
    if (designation) { conditions.push(`m.designation = $${idx}`); params.push(designation); idx++; }
    if (isWorker !== undefined && isWorker !== '') {
      conditions.push(`m.is_worker = $${idx}`);
      params.push(isWorker === 'true' || isWorker === true);
      idx++;
    }
    if (hasChildren === 'true' || hasChildren === true) {
      conditions.push(`(m.has_children = true OR COALESCE(m.children_count, 0) > 0 OR COALESCE(m.teenagers_count, 0) > 0)`);
    }
    if (birthdayMonth) {
      conditions.push(`EXTRACT(MONTH FROM m.date_of_birth) = $${idx}`);
      params.push(parseInt(birthdayMonth));
      idx++;
    }
    if (departmentId) {
      conditions.push(`EXISTS (SELECT 1 FROM member_departments md WHERE md.member_id = m.id AND md.department_id = $${idx} AND md.is_active = true)`);
      params.push(departmentId); idx++;
    }

    const where = conditions.join(' AND ');

    const countResult = await query(
      `SELECT COUNT(*) FROM members m
       LEFT JOIN fellowship_centers fc ON fc.id = m.fellowship_cell_id
       WHERE ${where}`,
      params
    );
    const total = parseInt(countResult.rows[0].count);

    params.push(parseInt(limit), offset);
    const { rows } = await query(
      `SELECT m.*, b.name as branch_name,
              fc.name as fellowship_cell_name, fc.meeting_day as fellowship_meeting_day, fc.meeting_time as fellowship_meeting_time,
              ap.first_name || ' ' || ap.last_name as assigned_pastor_name,
              sp.first_name || ' ' || sp.last_name as linked_spouse_name,
              sp.member_number as linked_spouse_member_number,
              COALESCE(json_agg(DISTINCT jsonb_build_object('id', d.id, 'name', d.name)) FILTER (WHERE d.id IS NOT NULL), '[]') as departments
       FROM members m
       LEFT JOIN branches b ON b.id = m.branch_id
       LEFT JOIN fellowship_centers fc ON fc.id = m.fellowship_cell_id
       LEFT JOIN members ap ON ap.id = m.assigned_pastor_id
       LEFT JOIN members sp ON sp.id = m.spouse_id
       LEFT JOIN member_departments md ON md.member_id = m.id AND md.is_active = true
       LEFT JOIN departments d ON d.id = md.department_id
       WHERE ${where}
       GROUP BY m.id, b.name, fc.name, fc.meeting_day, fc.meeting_time, ap.first_name, ap.last_name, sp.id, sp.first_name, sp.last_name, sp.member_number
       ORDER BY m.created_at DESC
       LIMIT $${idx} OFFSET $${idx + 1}`,
      params
    );

    const membersWithHouseholdCounts = await normalizeHouseholdChildrenCounts(churchId, rows);

    return res.json({
      success: true,
      data: membersWithHouseholdCounts,
      pagination: { total, page: parseInt(page), limit: parseInt(limit), totalPages: Math.ceil(total / limit) }
    });
  } catch (err) {
    logger.error(err.message, { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/members/:id
const getMember = async (req, res) => {
  const { id } = req.params;
  try {
    const params = [id, req.churchId];
    let branchCond = '';
    if (req.branchId) {
      params.push(req.branchId);
      branchCond = ' AND m.branch_id = $3';
    }
    const { rows } = await query(
      `SELECT m.*, b.name as branch_name,
              fc.name as fellowship_cell_name, fc.meeting_day as fellowship_meeting_day, fc.meeting_time as fellowship_meeting_time, fc.host_address as fellowship_cell_address,
              ap.first_name || ' ' || ap.last_name as assigned_pastor_name,
              sp.id as linked_spouse_id, sp.first_name as linked_spouse_first_name, sp.last_name as linked_spouse_last_name,
              sp.phone as linked_spouse_phone, sp.member_number as linked_spouse_member_number,
              COALESCE(json_agg(DISTINCT jsonb_build_object('id', d.id, 'name', d.name, 'role', md.role)) FILTER (WHERE d.id IS NOT NULL), '[]') as departments
       FROM members m
       LEFT JOIN branches b ON b.id = m.branch_id
       LEFT JOIN fellowship_centers fc ON fc.id = m.fellowship_cell_id
       LEFT JOIN members ap ON ap.id = m.assigned_pastor_id
       LEFT JOIN members sp ON sp.id = m.spouse_id
       LEFT JOIN member_departments md ON md.member_id = m.id AND md.is_active = true
       LEFT JOIN departments d ON d.id = md.department_id
       WHERE m.id = $1 AND m.church_id = $2${branchCond}
       GROUP BY m.id, b.name, fc.name, fc.meeting_day, fc.meeting_time, fc.host_address, ap.first_name, ap.last_name, sp.id, sp.first_name, sp.last_name, sp.phone, sp.member_number`,
      params
    );
    if (!rows[0]) return res.status(404).json({ success: false, message: 'Member not found' });
    const [member] = await normalizeHouseholdChildrenCounts(req.churchId, [rows[0]]);

    let householdMembers = [];
    if (member.family_id) {
      const famRes = await query(
        `SELECT id, first_name, last_name, member_number, phone, email, date_of_birth, marital_status,
                wedding_anniversary_date, profile_photo_url, is_primary_family_contact, family_role
         FROM members
         WHERE church_id = $1 AND family_id = $2 AND id != $3
         ORDER BY created_at ASC`,
        [req.churchId, member.family_id, member.id]
      );
      householdMembers = famRes.rows;
    }

    return res.json({ success: true, data: { ...member, household_members: householdMembers } });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// POST /api/members
const createMember = async (req, res) => {
  try {
    if (!(req.body.profilePhotoUrl || req.body.profile_photo_url || req.body.photoUrl || req.body.photo_url)) {
      return res.status(400).json({ success: false, message: 'A member headshot is required before registration.' });
    }
    const resolvedBranch = resolveWriteBranchId(req, req.body?.branchId);
    const payload = resolvedBranch !== null ? { ...req.body, branchId: resolvedBranch } : req.body;
    const record = await createMemberRecord({ churchId: req.churchId, data: payload, user: req.user });
    return res.status(201).json({ success: true, data: record });
  } catch (err) {
    logger.error(err.message, { error: err.message });
    return res.status(err.status || 500).json({ success: false, message: err.status ? err.message : 'Server error' });
  }
};

const ALLOWED_MEMBER_FIELDS = [
  'branch_id', 'first_name', 'last_name', 'middle_name', 'email', 'phone', 'phone_alt',
  'date_of_birth', 'gender', 'marital_status', 'wedding_anniversary_date', 'address', 'city', 'state', 'country',
  'occupation', 'employer', 'profile_photo_url', 'membership_status', 'membership_class',
  'join_date', 'baptism_date', 'water_baptized', 'holy_spirit_baptized', 'tithe_number',
  'emergency_contact_name', 'emergency_contact_phone', 'notes',
  'has_children', 'children_count', 'teenagers_count', 'children_details',
  'is_worker', 'worker_unit', 'worker_role', 'fellowship_cell_id',
  'designation', 'leadership_title', 'assigned_pastor_id',
  'family_id', 'spouse_id', 'spouse_name', 'spouse_phone', 'is_primary_family_contact', 'family_role',
  'email_marketing_consent'
];

// PUT /api/members/:id
const updateMember = async (req, res) => {
  const { id } = req.params;
  const updates = req.body || {};
  try {
    const validUpdates = {};
    Object.entries(updates).forEach(([k, v]) => {
      const snake = k.replace(/[A-Z]/g, l => `_${l.toLowerCase()}`);
      if (ALLOWED_MEMBER_FIELDS.includes(snake)) {
        validUpdates[snake] = v === '' ? null : v;
      }
    });

    const fields = Object.keys(validUpdates);
    if (!fields.length) {
      return res.status(400).json({ success: false, message: 'No editable fields provided' });
    }

    if (Object.prototype.hasOwnProperty.call(validUpdates, 'email_marketing_consent')) {
      fields.push('email_marketing_consent_at');
      validUpdates.email_marketing_consent_at = new Date();
    }
    const setClause = fields.map((f, i) => `${f} = $${i + 3}`).join(', ');
    const values = fields.map(f => validUpdates[f]);
    const membershipStatusParam = values.length + 3;

    const { rows } = await query(
      `UPDATE members SET ${setClause},
       deactivated_at=CASE WHEN $${membershipStatusParam}='inactive' THEN COALESCE(deactivated_at,NOW())
         WHEN $${membershipStatusParam}='active' THEN NULL ELSE deactivated_at END,
       updated_at = NOW() WHERE id = $1 AND church_id = $2 RETURNING *`,
      [id, req.churchId, ...values, validUpdates.membership_status || null]
    );
    if (!rows[0]) return res.status(404).json({ success: false, message: 'Member not found' });

    // Establish reciprocal link on spouse if updated
    if (validUpdates.spouse_id) {
      const targetFamilyId = rows[0].family_id || id;
      await query(
        `UPDATE members
         SET spouse_id = $1, family_id = $2, marital_status = 'married',
             spouse_name = $3, spouse_phone = $4, is_primary_family_contact = false
         WHERE id = $5 AND church_id = $6`,
        [id, targetFamilyId, `${rows[0].first_name} ${rows[0].last_name}`.trim(), rows[0].phone, validUpdates.spouse_id, req.churchId]
      );
    } else if (validUpdates.spouse_id === null) {
      await query(
        `UPDATE members SET spouse_id = NULL WHERE spouse_id = $1 AND church_id = $2`,
        [id, req.churchId]
      );
    }

    // Sync fellowship cell membership if cell changed
    if (validUpdates.fellowship_cell_id) {
      await query(
        `INSERT INTO fellowship_members (id, church_id, center_id, member_id, role, status)
         VALUES ($1, $2, $3, $4, 'member', 'active')
         ON CONFLICT (center_id, member_id) DO NOTHING`,
        [uuidv4(), req.churchId, validUpdates.fellowship_cell_id, id]
      );
    }

    // Sync worker department if worker unit changed
    if (validUpdates.is_worker && validUpdates.worker_unit) {
      const deptRes = await query(
        `SELECT id FROM departments WHERE church_id = $1 AND (name ILIKE $2 OR id::text = $2) LIMIT 1`,
        [req.churchId, validUpdates.worker_unit]
      );
      if (deptRes.rows.length) {
        await query(
          `INSERT INTO member_departments (church_id, member_id, department_id, role, is_active)
           VALUES ($1, $2, $3, $4, true)
           ON CONFLICT DO NOTHING`,
          [req.churchId, id, deptRes.rows[0].id, validUpdates.worker_role || 'worker']
        );
      }
    }

    return res.json({ success: true, data: rows[0] });
  } catch (err) {
    logger.error('updateMember failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// POST /api/members/:id/link-spouse
const linkSpouse = async (req, res) => {
  const { id } = req.params;
  const { spouseMemberId } = req.body;
  const churchId = req.churchId;

  try {
    const { rows: memberRows } = await query(
      'SELECT id, first_name, last_name, phone, family_id, spouse_id FROM members WHERE id = $1 AND church_id = $2',
      [id, churchId]
    );
    if (!memberRows[0]) return res.status(404).json({ success: false, message: 'Member not found' });
    const currentMember = memberRows[0];

    if (!spouseMemberId) {
      if (currentMember.spouse_id) {
        await query('UPDATE members SET spouse_id = NULL WHERE id = $1 AND church_id = $2', [currentMember.spouse_id, churchId]);
      }
      await query('UPDATE members SET spouse_id = NULL, spouse_name = NULL, spouse_phone = NULL WHERE id = $1 AND church_id = $2', [id, churchId]);
      return res.json({ success: true, message: 'Spouse unlinked successfully' });
    }

    if (spouseMemberId === id) {
      return res.status(400).json({ success: false, message: 'Cannot link member to themselves' });
    }

    const { rows: spouseRows } = await query(
      'SELECT id, first_name, last_name, phone, family_id, children_count, teenagers_count, children_details, has_children FROM members WHERE id = $1 AND church_id = $2',
      [spouseMemberId, churchId]
    );
    if (!spouseRows[0]) return res.status(404).json({ success: false, message: 'Target spouse member not found' });
    const targetSpouse = spouseRows[0];

    const targetFamilyId = currentMember.family_id || targetSpouse.family_id || currentMember.id;

    // Link current member
    await query(
      `UPDATE members
       SET spouse_id = $1, spouse_name = $2, spouse_phone = $3, family_id = $4, marital_status = 'married'
       WHERE id = $5 AND church_id = $6`,
      [targetSpouse.id, `${targetSpouse.first_name} ${targetSpouse.last_name}`.trim(), targetSpouse.phone, targetFamilyId, id, churchId]
    );

    // Link target spouse (reciprocal)
    await query(
      `UPDATE members
       SET spouse_id = $1, spouse_name = $2, spouse_phone = $3, family_id = $4, marital_status = 'married', is_primary_family_contact = false
       WHERE id = $5 AND church_id = $6`,
      [currentMember.id, `${currentMember.first_name} ${currentMember.last_name}`.trim(), currentMember.phone, targetFamilyId, targetSpouse.id, churchId]
    );

    return res.json({
      success: true,
      message: `Successfully linked ${currentMember.first_name} with ${targetSpouse.first_name} in household unit`
    });
  } catch (err) {
    logger.error('linkSpouse error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/members/:id/family
const getFamily = async (req, res) => {
  const { id } = req.params;
  const churchId = req.churchId;

  try {
    const { rows: memberRows } = await query(
      'SELECT id, first_name, last_name, family_id, spouse_id, spouse_name, spouse_phone, has_children, children_count, teenagers_count, children_details, wedding_anniversary_date FROM members WHERE id = $1 AND church_id = $2',
      [id, churchId]
    );
    if (!memberRows[0]) return res.status(404).json({ success: false, message: 'Member not found' });
    const [member] = await normalizeHouseholdChildrenCounts(churchId, memberRows);

    const familyId = member.family_id || member.id;
    const { rows: householdMembers } = await query(
      `SELECT id, first_name, last_name, member_number, phone, email, date_of_birth, marital_status,
              wedding_anniversary_date, profile_photo_url, is_primary_family_contact, family_role
       FROM members
       WHERE church_id = $1 AND (family_id = $2 OR id = $3 OR spouse_id = $3)
       ORDER BY (id = $3) DESC, created_at ASC`,
      [churchId, familyId, id]
    );

    return res.json({
      success: true,
      data: {
        familyId,
        member,
        householdMembers,
        childrenCount: member.children_count || 0,
        teenagersCount: member.teenagers_count || 0,
        childrenDetails: member.children_details || null,
        hasChildren: member.has_children || false,
      }
    });
  } catch (err) {
    logger.error('getFamily error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// DELETE /api/members/:id (soft delete or permanent delete via ?permanent=true)
const deleteMember = async (req, res) => {
  const { id } = req.params;
  const isPermanent = req.query.permanent === 'true';
  try {
    if (isPermanent) {
      return res.status(409).json({ success: false, message: 'Permanent deletion requires a second administrator’s approval. Create an erasure request from Data Management.' });
    }
    const params = [id, req.churchId];
    let branchCond = '';
    if (req.branchId) {
      params.push(req.branchId);
      branchCond = ' AND branch_id = $3';
    }

    const { rows } = await query(
      `UPDATE members SET membership_status = 'inactive',deactivated_at=COALESCE(deactivated_at,NOW()) WHERE id = $1 AND church_id = $2${branchCond} RETURNING id, first_name, last_name`,
      params
    );
    if (!rows[0]) return res.status(404).json({ success: false, message: 'Member not found' });
    logger.info('Member deactivated', { action: 'member_deactivate', performedBy: req.user.id, memberId: id, churchId: req.churchId });
    return res.json({ success: true, message: 'Member deactivated' });
  } catch (err) {
    logger.error('deleteMember error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/members/stats
const getMemberStats = async (req, res) => {
  try {
    const params = [req.churchId];
    let branchCond = '';
    if (req.branchId) {
      params.push(req.branchId);
      branchCond = ' AND m.branch_id = $2';
    }
    const { rows } = await query(
      `WITH linked_child_counts AS (
         SELECT church_id, family_id,
                COUNT(*) FILTER (WHERE date_of_birth IS NULL OR date_of_birth > CURRENT_DATE - INTERVAL '13 years')::int AS children_count,
                COUNT(*) FILTER (WHERE date_of_birth IS NOT NULL AND date_of_birth <= CURRENT_DATE - INTERVAL '13 years')::int AS teenagers_count
         FROM members
         WHERE family_id IS NOT NULL AND family_role = 'child'
         GROUP BY church_id, family_id
       )
       SELECT
        COUNT(*) FILTER (WHERE m.membership_status = 'active') as active,
        COUNT(*) FILTER (WHERE m.membership_status = 'pending_review') as pending_review,
        COUNT(*) FILTER (WHERE m.membership_status = 'inactive') as inactive,
        COUNT(*) FILTER (WHERE m.membership_class = 'child') as children,
        COUNT(*) FILTER (WHERE m.membership_class = 'youth') as youth,
        COALESCE(SUM(CASE WHEN cc.family_id IS NOT NULL THEN cc.children_count ELSE COALESCE(m.children_count, 0) END) FILTER (WHERE m.is_primary_family_contact = true OR m.is_primary_family_contact IS NULL), 0)::int as total_children,
        COALESCE(SUM(CASE WHEN cc.family_id IS NOT NULL THEN cc.teenagers_count ELSE COALESCE(m.teenagers_count, 0) END) FILTER (WHERE m.is_primary_family_contact = true OR m.is_primary_family_contact IS NULL), 0)::int as total_teenagers,
        COUNT(DISTINCT COALESCE(m.family_id, m.id)) FILTER (WHERE m.has_children = true OR COALESCE(m.children_count, 0) > 0 OR COALESCE(m.teenagers_count, 0) > 0) as families_with_children,
        COUNT(DISTINCT m.family_id) FILTER (WHERE m.spouse_id IS NOT NULL) as married_households_count,
        COUNT(*) FILTER (WHERE m.is_worker = true) as workers_count,
        COUNT(*) FILTER (WHERE m.designation = 'pastor') as pastors_count,
        COUNT(*) FILTER (WHERE m.designation = 'director') as directors_count,
        COUNT(*) FILTER (WHERE m.designation = 'hod') as hods_count,
        COUNT(*) FILTER (WHERE m.designation = 'minister') as ministers_count,
        COUNT(*) FILTER (WHERE m.fellowship_cell_id IS NOT NULL) as cell_members_count,
        COUNT(*) FILTER (WHERE m.date_of_birth IS NOT NULL AND EXTRACT(MONTH FROM m.date_of_birth) = EXTRACT(MONTH FROM CURRENT_DATE)) as birthdays_this_month,
        COUNT(*) FILTER (WHERE m.date_of_birth IS NOT NULL AND EXTRACT(MONTH FROM m.date_of_birth) = EXTRACT(MONTH FROM CURRENT_DATE) AND EXTRACT(DAY FROM m.date_of_birth) = EXTRACT(DAY FROM CURRENT_DATE)) as birthdays_today,
        COUNT(*) FILTER (WHERE m.marital_status = 'married') as married_members_count,
        COUNT(*) FILTER (WHERE m.wedding_anniversary_date IS NOT NULL AND EXTRACT(MONTH FROM m.wedding_anniversary_date) = EXTRACT(MONTH FROM CURRENT_DATE)) as anniversaries_this_month,
        COUNT(*) FILTER (WHERE m.wedding_anniversary_date IS NOT NULL AND EXTRACT(MONTH FROM m.wedding_anniversary_date) = EXTRACT(MONTH FROM CURRENT_DATE) AND EXTRACT(DAY FROM m.wedding_anniversary_date) = EXTRACT(DAY FROM CURRENT_DATE)) as anniversaries_today,
        COUNT(*) FILTER (WHERE m.gender = 'male') as male,
        COUNT(*) FILTER (WHERE m.gender = 'female') as female,
        COUNT(*) FILTER (WHERE m.created_at >= NOW() - INTERVAL '30 days') as new_this_month
       FROM members m
       LEFT JOIN linked_child_counts cc ON cc.church_id = m.church_id AND cc.family_id = m.family_id
       WHERE m.church_id = $1${branchCond}`,
      params
    );
    return res.json({ success: true, data: rows[0] });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/members/birthdays
const getUpcomingBirthdays = async (req, res) => {
  try {
    const { days = 30, month } = req.query;
    let monthCondition = '';
    const params = [req.churchId];

    if (month) {
      params.push(parseInt(month));
      monthCondition = `AND EXTRACT(MONTH FROM m.date_of_birth) = $${params.length}`;
    }

    const { rows } = await query(
      `SELECT 
        m.id, m.first_name, m.last_name, m.email, m.phone, m.profile_photo_url,
        m.date_of_birth, m.member_number,
        EXTRACT(DAY FROM m.date_of_birth)::int as birth_day,
        EXTRACT(MONTH FROM m.date_of_birth)::int as birth_month,
        (
          MAKE_DATE(
            CASE 
              WHEN (EXTRACT(MONTH FROM m.date_of_birth) < EXTRACT(MONTH FROM CURRENT_DATE))
                OR (EXTRACT(MONTH FROM m.date_of_birth) = EXTRACT(MONTH FROM CURRENT_DATE) AND EXTRACT(DAY FROM m.date_of_birth) < EXTRACT(DAY FROM CURRENT_DATE))
              THEN EXTRACT(YEAR FROM CURRENT_DATE)::int + 1
              ELSE EXTRACT(YEAR FROM CURRENT_DATE)::int
            END,
            EXTRACT(MONTH FROM m.date_of_birth)::int,
            CASE 
              WHEN EXTRACT(MONTH FROM m.date_of_birth) = 2 AND EXTRACT(DAY FROM m.date_of_birth) = 29 THEN 28
              ELSE EXTRACT(DAY FROM m.date_of_birth)::int
            END
          ) - CURRENT_DATE
        )::int as days_until,
        (EXTRACT(MONTH FROM m.date_of_birth) = EXTRACT(MONTH FROM CURRENT_DATE) AND EXTRACT(DAY FROM m.date_of_birth) = EXTRACT(DAY FROM CURRENT_DATE)) as is_today
       FROM members m
       WHERE m.church_id = $1 AND m.date_of_birth IS NOT NULL AND m.membership_status = 'active' ${monthCondition}
       ORDER BY days_until ASC
       LIMIT 50`,
      params
    );

    const filtered = month ? rows : rows.filter(r => r.days_until <= parseInt(days));

    return res.json({ success: true, data: filtered });
  } catch (err) {
    logger.error('getUpcomingBirthdays error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// POST /api/members/:id/birthday-wish
const sendBirthdayWish = async (req, res) => {
  const { id } = req.params;
  const { channel = 'whatsapp', customMessage } = req.body;
  const { sendWhatsApp, sendSMS } = require('../services/smsService');
  const { sendEmail } = require('../services/emailService');

  try {
    const { rows } = await query(
      `SELECT m.*, ch.name as church_name, ch.settings as church_settings
       FROM members m
       JOIN churches ch ON ch.id = m.church_id
       WHERE m.id = $1 AND m.church_id = $2`,
      [id, req.churchId]
    );

    if (!rows[0]) return res.status(404).json({ success: false, message: 'Member not found' });
    const member = rows[0];
    const churchSettings = member.church_settings?.messaging || {};

    const greeting = customMessage || 
      `Happy Birthday, ${member.first_name}! 🎂🎉\n\nThe leadership and family of ${member.church_name} celebrate God's amazing grace and faithfulness in your life today! May this new year overflow with divine wisdom, health, joy, and peace in Jesus' name! Have a glorious celebration! ✨`;

    let delivered = false;
    let channelUsed = channel;

    if ((channel === 'whatsapp' || channel === 'all') && member.phone) {
      const waResult = await sendWhatsApp({ to: member.phone, body: greeting }, churchSettings);
      delivered = delivered || waResult.success;
    }
    if ((channel === 'sms' || channel === 'all') && member.phone && !delivered) {
      const smsResult = await sendSMS({ to: member.phone, body: greeting }, churchSettings);
      delivered = delivered || smsResult.success;
    }
    if ((channel === 'email' || channel === 'all') && member.email) {
      await sendEmail({
        to: member.email,
        subject: `Happy Birthday from ${member.church_name}! 🎂🎉`,
        html: `<div style="font-family: sans-serif; padding: 20px; line-height: 1.6; color: #333;">
          <h2 style="color: #4f46e5;">Happy Birthday, ${member.first_name}! 🎂🎉</h2>
          <p>${greeting.replace(/\n/g, '<br/>')}</p>
          <p style="margin-top: 30px; font-weight: bold;">With love and prayers,<br/>${member.church_name}</p>
        </div>`,
      });
      delivered = true;
    }

    await query(
      `UPDATE members SET last_birthday_wish_year = EXTRACT(YEAR FROM CURRENT_DATE) WHERE id = $1`,
      [id]
    );

    return res.json({
      success: true,
      message: `Birthday greeting dispatched to ${member.first_name}!`,
      channel: channelUsed,
      delivered
    });
  } catch (err) {
    logger.error('sendBirthdayWish error', { error: err.message });
    return res.status(500).json({ success: false, message: err.message || 'Failed to send birthday wish' });
  }
};

// GET /api/members/anniversaries
const getUpcomingAnniversaries = async (req, res) => {
  try {
    const { days = 30, month } = req.query;
    let monthCondition = '';
    const params = [req.churchId];

    if (month) {
      params.push(parseInt(month));
      monthCondition = `AND EXTRACT(MONTH FROM m.wedding_anniversary_date) = $${params.length}`;
    }

    const { rows } = await query(
      `SELECT 
        m.id, m.first_name, m.last_name, m.email, m.phone, m.profile_photo_url,
        m.marital_status, m.wedding_anniversary_date, m.member_number,
        EXTRACT(DAY FROM m.wedding_anniversary_date)::int as anniv_day,
        EXTRACT(MONTH FROM m.wedding_anniversary_date)::int as anniv_month,
        EXTRACT(YEAR FROM m.wedding_anniversary_date)::int as anniv_year,
        (
          MAKE_DATE(
            CASE 
              WHEN (EXTRACT(MONTH FROM m.wedding_anniversary_date) < EXTRACT(MONTH FROM CURRENT_DATE))
                OR (EXTRACT(MONTH FROM m.wedding_anniversary_date) = EXTRACT(MONTH FROM CURRENT_DATE) AND EXTRACT(DAY FROM m.wedding_anniversary_date) < EXTRACT(DAY FROM CURRENT_DATE))
              THEN EXTRACT(YEAR FROM CURRENT_DATE)::int + 1
              ELSE EXTRACT(YEAR FROM CURRENT_DATE)::int
            END,
            EXTRACT(MONTH FROM m.wedding_anniversary_date)::int,
            CASE 
              WHEN EXTRACT(MONTH FROM m.wedding_anniversary_date) = 2 AND EXTRACT(DAY FROM m.wedding_anniversary_date) = 29 THEN 28
              ELSE EXTRACT(DAY FROM m.wedding_anniversary_date)::int
            END
          ) - CURRENT_DATE
        )::int as days_until,
        (EXTRACT(MONTH FROM m.wedding_anniversary_date) = EXTRACT(MONTH FROM CURRENT_DATE) AND EXTRACT(DAY FROM m.wedding_anniversary_date) = EXTRACT(DAY FROM CURRENT_DATE)) as is_today
       FROM members m
       WHERE m.church_id = $1 AND m.wedding_anniversary_date IS NOT NULL AND m.membership_status = 'active' AND m.marital_status = 'married' ${monthCondition}
       ORDER BY days_until ASC
       LIMIT 50`,
      params
    );

    const filtered = month ? rows : rows.filter(r => r.days_until <= parseInt(days));

    return res.json({ success: true, data: filtered });
  } catch (err) {
    logger.error('getUpcomingAnniversaries error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// POST /api/members/:id/anniversary-wish
const sendAnniversaryWish = async (req, res) => {
  const { id } = req.params;
  const { channel = 'whatsapp', customMessage } = req.body;
  const { sendWhatsApp, sendSMS } = require('../services/smsService');
  const { sendEmail } = require('../services/emailService');

  try {
    const { rows } = await query(
      `SELECT m.*, ch.name as church_name, ch.settings as church_settings
       FROM members m
       JOIN churches ch ON ch.id = m.church_id
       WHERE m.id = $1 AND m.church_id = $2`,
      [id, req.churchId]
    );

    if (!rows[0]) return res.status(404).json({ success: false, message: 'Member not found' });
    const member = rows[0];
    const churchSettings = member.church_settings?.messaging || {};

    const greeting = customMessage || 
      `Happy Wedding Anniversary, ${member.first_name} & Family! 💍🥂💒\n\nThe pastoral leadership and family of ${member.church_name} rejoice with you on your wedding anniversary today! We pray for continuous harmony, divine health, supernatural joy, and prosperity in your home in Jesus' name! Have a wonderful celebration! ✨`;

    let delivered = false;
    let channelUsed = channel;

    if ((channel === 'whatsapp' || channel === 'all') && member.phone) {
      const waResult = await sendWhatsApp({ to: member.phone, body: greeting }, churchSettings);
      delivered = delivered || waResult.success;
    }
    if ((channel === 'sms' || channel === 'all') && member.phone && !delivered) {
      const smsResult = await sendSMS({ to: member.phone, body: greeting }, churchSettings);
      delivered = delivered || smsResult.success;
    }
    if ((channel === 'email' || channel === 'all') && member.email) {
      await sendEmail({
        to: member.email,
        subject: `Happy Wedding Anniversary from ${member.church_name}! 💍💒`,
        html: `<div style="font-family: sans-serif; padding: 20px; line-height: 1.6; color: #333;">
          <h2 style="color: #92400e;">Happy Wedding Anniversary, ${member.first_name}! 💍🥂</h2>
          <p>${greeting.replace(/\n/g, '<br/>')}</p>
          <p style="margin-top: 30px; font-weight: bold;">With love and prayers,<br/>${member.church_name}</p>
        </div>`,
      }, churchSettings);
      delivered = true;
    }

    await query(
      `UPDATE members SET last_anniversary_wish_year = EXTRACT(YEAR FROM CURRENT_DATE) WHERE id = $1`,
      [id]
    );

    return res.json({
      success: true,
      message: `Wedding anniversary greeting dispatched to ${member.first_name}!`,
      channel: channelUsed,
      delivered
    });
  } catch (err) {
    logger.error('sendAnniversaryWish error', { error: err.message });
    return res.status(500).json({ success: false, message: err.message || 'Failed to send wedding anniversary wish' });
  }
};

// GET /api/members/:id/virtual-account
const getMemberVirtualAccount = async (req, res) => {
  const { id } = req.params;
  const churchId = req.churchId;
  try {
    const { rows } = await query(
      `SELECT mva.*,
         COALESCE((
           SELECT SUM(amount) FROM transactions
           WHERE member_id = mva.member_id AND payment_method = 'bank_transfer'
         ), 0) as total_given
       FROM member_virtual_accounts mva
       WHERE mva.member_id = $1 AND mva.church_id = $2 AND mva.is_active = true`,
      [id, churchId]
    );
    return res.json({ success: true, data: rows[0] || null });
  } catch (err) {
    logger.error('getMemberVirtualAccount error:', { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// POST /api/members/:id/virtual-account
const assignMemberVirtualAccount = async (req, res) => {
  const { id } = req.params;
  const churchId = req.churchId;
  try {
    const memberRes = await query(
      `SELECT id, first_name, last_name, email, phone FROM members WHERE id = $1 AND church_id = $2`,
      [id, churchId]
    );
    if (!memberRes.rows[0]) {
      return res.status(404).json({ success: false, message: 'Member not found' });
    }
    const churchRes = await query(
      `SELECT name, payment_settings FROM churches WHERE id = $1`,
      [churchId]
    );
    const church = churchRes.rows[0] || {};

    const account = await paymentService.assignDedicatedVirtualAccount({
      churchId,
      member: memberRes.rows[0],
      churchName: church.name,
      churchSettings: church.payment_settings,
    });

    return res.json({ success: true, data: account });
  } catch (err) {
    logger.error('assignMemberVirtualAccount error:', { error: err.message });
    return res.status(500).json({ success: false, message: 'Failed to assign virtual bank account' });
  }
};

module.exports = {
  getMembers,
  getMember,
  createMember,
  updateMember,
  deleteMember,
  getMemberStats,
  getUpcomingBirthdays,
  sendBirthdayWish,
  getUpcomingAnniversaries,
  sendAnniversaryWish,
  linkSpouse,
  getFamily,
  getMemberVirtualAccount,
  assignMemberVirtualAccount
};
