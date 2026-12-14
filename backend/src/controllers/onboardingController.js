const { query } = require('../config/database');

const OPTIONAL_STEPS = new Set(['communications', 'team']);

async function getChecklist(req, res) {
  try {
    const [church, branches, members, accounts, users, completions] = await Promise.all([
      query('SELECT name, address, currency, timezone FROM churches WHERE id = $1', [req.churchId]),
      query('SELECT COUNT(*)::int AS count FROM branches WHERE church_id = $1 AND is_active = true', [req.churchId]),
      query("SELECT COUNT(*)::int AS count FROM members WHERE church_id = $1 AND membership_status = 'active'", [req.churchId]),
      query('SELECT COUNT(*)::int AS count FROM finance_accounts WHERE church_id = $1', [req.churchId]),
      query('SELECT COUNT(*)::int AS count FROM users WHERE church_id = $1 AND is_active = true', [req.churchId]),
      query('SELECT step_key, status, completed_at FROM church_onboarding_steps WHERE church_id = $1', [req.churchId]),
    ]);
    const acknowledged = new Map(completions.rows.map((row) => [row.step_key, row]));
    const steps = [
      { id: 'profile', title: 'Confirm your ministry profile', description: 'Add your address and confirm your currency and timezone.', href: '/settings', complete: Boolean(church.rows[0]?.name && church.rows[0]?.address && church.rows[0]?.currency && church.rows[0]?.timezone), required: true },
      { id: 'branches', title: 'Set up your branch', description: 'Review the headquarters branch or add additional branches.', href: '/branches', complete: Number(branches.rows[0]?.count || 0) > 0, required: true },
      { id: 'members', title: 'Add your first members', description: 'Create a member or import your ministry directory.', href: '/members', complete: Number(members.rows[0]?.count || 0) > 0, required: true },
      { id: 'finance', title: 'Set up a giving account', description: 'Add the account your finance team uses to record giving.', href: '/finance', complete: Number(accounts.rows[0]?.count || 0) > 0, required: true },
      { id: 'communications', title: 'Configure ministry communications', description: 'Choose an email or SMS provider, or skip this until you need it.', href: '/settings', complete: acknowledged.get('communications')?.status === 'completed', required: false },
      { id: 'team', title: 'Invite your team', description: 'Invite staff who will help manage the ministry, or skip for now.', href: '/users', complete: Number(users.rows[0]?.count || 0) > 1 || acknowledged.get('team')?.status === 'completed', required: false },
    ].map((step) => ({ ...step, status: acknowledged.get(step.id)?.status || null }));
    const completed = steps.filter((step) => step.complete).length;
    return res.json({ success: true, data: { steps, completed, total: steps.length, percent: Math.round((completed / steps.length) * 100) } });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Unable to load ministry setup checklist' });
  }
}

async function acknowledgeOptionalStep(req, res) {
  const { step } = req.params;
  const status = req.body?.status === 'skipped' ? 'skipped' : 'completed';
  if (!OPTIONAL_STEPS.has(step)) return res.status(400).json({ success: false, message: 'This setup step must be completed from its linked page' });
  try {
    await query(
      `INSERT INTO church_onboarding_steps (church_id, step_key, status, completed_by, completed_at)
       VALUES ($1,$2,$3,$4,NOW()) ON CONFLICT (church_id,step_key) DO UPDATE SET
         status=EXCLUDED.status,completed_by=EXCLUDED.completed_by,completed_at=NOW()`,
      [req.churchId, step, status, req.user.id]
    );
    return getChecklist(req, res);
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Unable to save setup progress' });
  }
}

module.exports = { getChecklist, acknowledgeOptionalStep };
