const { query, getClient } = require('../config/database');
const { v4: uuidv4 } = require('uuid');
const logger = require('../config/logger');
const { resolveWriteBranchId, applyBranchFilter } = require('../utils/branchScope');
const { syncBudgetSpend } = require('../utils/budgetSync');

const writeFinanceAudit = async (client, req, action, resourceId, oldValues = null, newValues = null) => {
  await client.query(
    `INSERT INTO audit_logs (church_id, user_id, action, resource_type, resource_id, old_values, new_values, ip_address, user_agent)
     VALUES ($1,$2,$3,'transaction',$4,$5::jsonb,$6::jsonb,$7,$8)`,
    [req.churchId, req.user.id, action, resourceId, oldValues ? JSON.stringify(oldValues) : null,
      newValues ? JSON.stringify(newValues) : null, req.ip || null, req.headers?.['user-agent'] || null]
  );
};
const validateFinanceReferences = async (client, { churchId, branchId, accountId, categoryId, memberId, eventId, budgetId }) => {
  if (branchId) {
    const { rows } = await client.query('SELECT id FROM branches WHERE id = $1 AND church_id = $2', [branchId, churchId]);
    if (!rows[0]) return { valid: false, status: 400, message: 'Branch does not belong to this church' };
  }
  const refs = [
    ['finance_accounts', accountId, 'Finance account', true],
    ['giving_categories', categoryId, 'Giving category', true],
    ['members', memberId, 'Member', true],
    ['events', eventId, 'Event', true],
    ['budgets', budgetId, 'Budget', true],
  ];
  for (const [table, id, label, branchScoped] of refs) {
    if (!id) continue;
    const branchColumn = branchScoped ? ', branch_id' : '';
    const { rows } = await client.query(`SELECT id${branchColumn} FROM ${table} WHERE id = $1 AND church_id = $2`, [id, churchId]);
    if (!rows[0]) return { valid: false, status: 400, message: `${label} does not belong to this church` };
    if (branchScoped && rows[0].branch_id && rows[0].branch_id !== (branchId || null)) {
      return { valid: false, status: 403, message: `${label} is outside your branch` };
    }
  }
  return { valid: true };
};

// GET /api/finance/transactions
const getTransactions = async (req, res) => {
  const { page = 1, limit = 20, type, categoryId, memberId, startDate, endDate, branchId, serviceType, eventId } = req.query;
  const offset = (page - 1) * limit;

  try {
    let conditions = ['t.church_id = $1'];
    let params = [req.churchId];
    let idx = 2;

    if (req.branchId) {
      idx = applyBranchFilter(req, 't.branch_id', conditions, params, idx);
    } else if (branchId) {
      conditions.push(`t.branch_id = $${idx++}`); params.push(branchId);
    }
    if (type) { conditions.push(`t.transaction_type = $${idx++}`); params.push(type); }
    if (categoryId) { conditions.push(`t.category_id = $${idx++}`); params.push(categoryId); }
    if (memberId) { conditions.push(`t.member_id = $${idx++}`); params.push(memberId); }
    if (serviceType) { conditions.push(`t.service_type = $${idx++}`); params.push(serviceType); }
    if (eventId) { conditions.push(`t.event_id = $${idx++}`); params.push(eventId); }
    if (startDate) { conditions.push(`t.transaction_date >= $${idx++}`); params.push(startDate); }
    if (endDate) { conditions.push(`t.transaction_date <= $${idx++}`); params.push(endDate); }

    const where = conditions.join(' AND ');
    const countRes = await query(`SELECT COUNT(*) FROM transactions t WHERE ${where}`, params);

    params.push(parseInt(limit), offset);
    const { rows } = await query(
      `SELECT t.*,
              m.first_name || ' ' || m.last_name as member_name,
              gc.name as category_name,
              fa.name as account_name,
              e.title as event_title,
              e.event_type as event_type,
              u.first_name || ' ' || u.last_name as recorded_by_name
       FROM transactions t
       LEFT JOIN members m ON m.id = t.member_id
       LEFT JOIN giving_categories gc ON gc.id = t.category_id
       LEFT JOIN finance_accounts fa ON fa.id = t.account_id
       LEFT JOIN events e ON e.id = t.event_id
       LEFT JOIN users u ON u.id = t.recorded_by
       WHERE ${where}
       ORDER BY t.transaction_date DESC, t.created_at DESC
       LIMIT $${idx} OFFSET $${idx + 1}`,
      params
    );

    return res.json({
      success: true,
      data: rows,
      pagination: {
        total: parseInt(countRes.rows[0].count),
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(countRes.rows[0].count / limit)
      }
    });
  } catch (err) {
    logger.error(err.message, { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// POST /api/finance/transactions
const createTransaction = async (req, res) => {
  const {
    accountId, categoryId, memberId, transactionType, amount,
    description, paymentMethod, transactionDate, eventId, notes, branchId, budgetId, serviceType
  } = req.body;

  const finalBranchId = resolveWriteBranchId(req, branchId);
  const effectiveDate = transactionDate || new Date();

  const client = await getClient();
  try {
    await client.query('BEGIN');

    const referenceCheck = await validateFinanceReferences(client, {
      churchId: req.churchId, branchId: finalBranchId, accountId, categoryId, memberId, eventId, budgetId,
    });
    if (!referenceCheck.valid) {
      await client.query('ROLLBACK');
      return res.status(referenceCheck.status).json({ success: false, message: referenceCheck.message });
    }

    const { rows: churchRows } = await client.query('SELECT settings FROM churches WHERE id = $1', [req.churchId]);
    const approvalRequired = churchRows[0]?.settings?.finance?.requireApproval === true;
    const initialStatus = approvalRequired ? 'pending' : 'completed';
    const id = uuidv4();
    const reference = `TXN-${uuidv4()}`;
    const { rows } = await client.query(
      `INSERT INTO transactions (
        id, church_id, branch_id, account_id, category_id, member_id,
        transaction_type, amount, description, reference, payment_method,
        transaction_date, event_id, service_type, budget_id, recorded_by, notes, status
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
      [
        id, req.churchId, finalBranchId, accountId || null, categoryId || null, memberId || null,
        transactionType, amount, description || null, reference, paymentMethod || null,
        effectiveDate, eventId || null, serviceType || null, budgetId || null, req.user.id, notes || null, initialStatus
      ]
    );

    // Update account balance atomically
    if (accountId && initialStatus === 'completed') {
      const numAmount = parseFloat(amount);
      const balanceChange = transactionType === 'income' ? numAmount : -numAmount;
      const accRes = await client.query(
        'UPDATE finance_accounts SET balance = balance + $1 WHERE id = $2 AND church_id = $3 RETURNING id',
        [balanceChange, accountId, req.churchId]
      );
      if (!accRes.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Finance account not found in this church' });
      }
    }

    if (transactionType === 'expense' && initialStatus === 'completed') {
      await syncBudgetSpend(client, {
        churchId: req.churchId,
        branchId: finalBranchId,
        amount,
        transactionDate: effectiveDate,
        budgetId: budgetId || null,
      });
    }

    await writeFinanceAudit(client, req, 'transaction.created', id, null, { transactionType, amount, status: initialStatus, reference });
    await client.query('COMMIT');
    return res.status(201).json({ success: true, data: rows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
    logger.error(err.message, { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  } finally {
    client.release();
  }
};

// GET /api/finance/summary
const getFinanceSummary = async (req, res) => {
  const { period = 'month' } = req.query;
  const interval = period === 'year' ? '1 year' : period === 'week' ? '7 days' : '30 days';
  const branchParams = [req.churchId];
  let txBranchCond = '';
  let accBranchCond = '';
  if (req.branchId) {
    branchParams.push(req.branchId);
    txBranchCond = ' AND branch_id = $2';
    accBranchCond = ' AND (branch_id = $2 OR branch_id IS NULL)';
  }

  try {
    const intervalParamIdx = branchParams.length + 1;
    const summaryParams = [...branchParams, interval];

    const [summary, byCategory, byServiceType, monthlyTrend, accounts] = await Promise.all([
      query(
        `SELECT
          SUM(amount) FILTER (WHERE transaction_type = 'income') as total_income,
          SUM(amount) FILTER (WHERE transaction_type = 'expense') as total_expense,
          SUM(amount) FILTER (WHERE transaction_type = 'income' AND transaction_date >= NOW() - $${intervalParamIdx}::interval) as period_income,
          SUM(amount) FILTER (WHERE transaction_type = 'expense' AND transaction_date >= NOW() - $${intervalParamIdx}::interval) as period_expense
         FROM transactions WHERE church_id = $1${txBranchCond} AND status = 'completed'`,
        summaryParams
      ),
      query(
        `SELECT gc.name, SUM(t.amount) as total, COUNT(*) as count
         FROM transactions t
         JOIN giving_categories gc ON gc.id = t.category_id
         WHERE t.church_id = $1${req.branchId ? ' AND t.branch_id = $2' : ''} AND t.transaction_type = 'income'
           AND t.status = 'completed'
           AND t.transaction_date >= NOW() - $${intervalParamIdx}::interval
         GROUP BY gc.name ORDER BY total DESC`,
        summaryParams
      ),
      query(
        `SELECT COALESCE(t.service_type, e.event_type, 'general') as service_type,
                COALESCE(gc.name, 'Uncategorized') as category_name,
                SUM(t.amount) as total,
                COUNT(*) as count
         FROM transactions t
         LEFT JOIN giving_categories gc ON gc.id = t.category_id
         LEFT JOIN events e ON e.id = t.event_id
         WHERE t.church_id = $1${req.branchId ? ' AND t.branch_id = $2' : ''} AND t.transaction_type = 'income'
           AND t.status = 'completed'
           AND t.transaction_date >= NOW() - $${intervalParamIdx}::interval
         GROUP BY COALESCE(t.service_type, e.event_type, 'general'), COALESCE(gc.name, 'Uncategorized')
         ORDER BY total DESC`,
        summaryParams
      ),
      query(
        `SELECT DATE_TRUNC('month', transaction_date) as month,
                SUM(amount) FILTER (WHERE transaction_type = 'income') as income,
                SUM(amount) FILTER (WHERE transaction_type = 'expense') as expense
         FROM transactions WHERE church_id = $1${txBranchCond} AND status = 'completed' AND transaction_date >= NOW() - INTERVAL '12 months'
         GROUP BY month ORDER BY month ASC`,
        branchParams
      ),
      query(
        `SELECT name, account_type, balance, currency FROM finance_accounts
         WHERE church_id = $1${accBranchCond} AND is_active = true ORDER BY balance DESC`,
        branchParams
      )
    ]);

    return res.json({
      success: true,
      data: {
        summary: summary.rows[0],
        byCategory: byCategory.rows,
        byServiceType: byServiceType?.rows || [],
        monthlyTrend: monthlyTrend.rows,
        accounts: accounts.rows
      }
    });
  } catch (err) {
    logger.error(err.message, { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/finance/accounts
const getAccounts = async (req, res) => {
  try {
    let conditions = ['church_id = $1', 'is_active = true'];
    let params = [req.churchId];
    applyBranchFilter(req, 'branch_id', conditions, params, 2, { allowNullBranch: true });
    const { rows } = await query(
      `SELECT * FROM finance_accounts WHERE ${conditions.join(' AND ')} ORDER BY name`,
      params
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// POST /api/finance/accounts
const createAccount = async (req, res) => {
  const { name, accountType, bankName, accountNumber, currency, branchId } = req.body;
  try {
    const finalBranchId = resolveWriteBranchId(req, branchId);
    const { rows } = await query(
      `INSERT INTO finance_accounts (id, church_id, branch_id, name, account_type, bank_name, account_number, currency)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [uuidv4(), req.churchId, finalBranchId, name, accountType, bankName || null, accountNumber || null, currency || 'NGN']
    );
    return res.status(201).json({ success: true, data: rows[0] });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// GET /api/finance/categories
const getCategories = async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT * FROM giving_categories WHERE church_id = $1 AND is_active = true ORDER BY name`,
      [req.churchId]
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// POST /api/finance/categories
const createCategory = async (req, res) => {
  const { name, description } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ success: false, message: 'Category name is required' });
  }
  try {
    const existing = await query(
      `SELECT id FROM giving_categories WHERE church_id = $1 AND LOWER(name) = LOWER($2) AND is_active = true`,
      [req.churchId, name.trim()]
    );
    if (existing.rows.length > 0) {
      return res.json({ success: true, data: existing.rows[0], message: 'Category already exists' });
    }
    const { rows } = await query(
      `INSERT INTO giving_categories (id, church_id, name, description) VALUES ($1,$2,$3,$4) RETURNING *`,
      [uuidv4(), req.churchId, name.trim(), description || null]
    );
    return res.status(201).json({ success: true, data: rows[0] });
  } catch (err) {
    logger.error(err.message, { error: err.message });
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// POST /api/finance/service-collections
// Record Sunday or Midweek service income broken down into Tithe, Offering, Seeds Sown, Donations, etc.
const SERVICE_LABELS = {
  sunday_service: 'Sunday Service',
  midweek: 'Midweek Service',
  special: 'Special Service',
};

const recordServiceCollection = async (req, res) => {
  const {
    serviceType = 'sunday_service',
    eventId = null,
    accountId = null,
    transactionDate,
    paymentMethod = 'cash',
    notes = '',
    branchId,
    breakdown = {},
    items = [],
  } = req.body;

  const normalizedLines = [];
  if (Array.isArray(items) && items.length > 0) {
    for (const it of items) {
      const amt = Number(it?.amount || 0);
      if (amt > 0 && it?.categoryName?.trim()) {
        normalizedLines.push({
          categoryName: it.categoryName.trim(),
          amount: amt,
          paymentMethod: it.paymentMethod || paymentMethod || 'cash',
          notes: it.notes || notes || null,
        });
      }
    }
  } else {
    const standardMap = [
      { key: 'tithe', label: 'Tithe' },
      { key: 'offering', label: 'Offering' },
      { key: 'seedsSown', label: 'Seeds Sown' },
      { key: 'donations', label: 'Donations' },
    ];
    for (const entry of standardMap) {
      const amt = Number(breakdown?.[entry.key] || 0);
      if (amt > 0) {
        normalizedLines.push({
          categoryName: entry.label,
          amount: amt,
          paymentMethod: paymentMethod || 'cash',
          notes: notes || null,
        });
      }
    }
  }

  if (normalizedLines.length === 0) {
    return res.status(400).json({
      success: false,
      message: 'Please enter at least one non-zero collection amount (Tithe, Offering, Seeds Sown, or Donations).',
    });
  }

  const finalBranchId = resolveWriteBranchId(req, branchId);
  const effectiveDate = transactionDate || new Date().toISOString().split('T')[0];
  const serviceLabel = SERVICE_LABELS[serviceType] || 'Service Collection';
  const batchRefBase = `SVC-${Date.now()}`;

  const client = await getClient();
  try {
    await client.query('BEGIN');

    const referenceCheck = await validateFinanceReferences(client, {
      churchId: req.churchId, branchId: finalBranchId, accountId, eventId,
    });
    if (!referenceCheck.valid) {
      await client.query('ROLLBACK');
      return res.status(referenceCheck.status).json({ success: false, message: referenceCheck.message });
    }

    const { rows: churchRows } = await client.query('SELECT settings FROM churches WHERE id = $1', [req.churchId]);
    const approvalRequired = churchRows[0]?.settings?.finance?.requireApproval === true;
    const initialStatus = approvalRequired ? 'pending' : 'completed';

    // Load active giving categories once to avoid redundant queries
    const catRes = await client.query(
      `SELECT id, name FROM giving_categories
       WHERE church_id = $1 AND is_active = true AND (branch_id IS NULL OR branch_id = $2)
       ORDER BY CASE WHEN branch_id = $2 THEN 0 ELSE 1 END`,
      [req.churchId, finalBranchId]
    );
    const catMap = new Map((catRes.rows || []).map((c) => [c.name.toLowerCase(), c.id]));

    const created = [];
    let totalCollected = 0;

    for (let i = 0; i < normalizedLines.length; i++) {
      const line = normalizedLines[i];
      let categoryId = catMap.get(line.categoryName.toLowerCase());
      if (!categoryId) {
        const newCatId = uuidv4();
        const insCat = await client.query(
          `INSERT INTO giving_categories (id, church_id, name) VALUES ($1, $2, $3) RETURNING id`,
          [newCatId, req.churchId, line.categoryName]
        );
        categoryId = insCat.rows?.[0]?.id || newCatId;
        catMap.set(line.categoryName.toLowerCase(), categoryId);
      }

      const txId = uuidv4();
      const reference = `${batchRefBase}-${i + 1}`;
      const description = `${serviceLabel} — ${line.categoryName}`;

      const { rows } = await client.query(
        `INSERT INTO transactions (
          id, church_id, branch_id, account_id, category_id,
          transaction_type, amount, description, reference, payment_method,
          transaction_date, event_id, service_type, recorded_by, notes, status
        ) VALUES ($1,$2,$3,$4,$5,'income',$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
        [
          txId,
          req.churchId,
          finalBranchId,
          accountId || null,
          categoryId,
          line.amount,
          description,
          reference,
          line.paymentMethod,
          effectiveDate,
          eventId || null,
          serviceType,
          req.user.id,
          line.notes,
          initialStatus,
        ]
      );
      if (rows[0]) created.push(rows[0]);
      totalCollected += line.amount;
    }

    if (accountId && totalCollected > 0 && initialStatus === 'completed') {
      const accRes = await client.query(
        `UPDATE finance_accounts SET balance = balance + $1 WHERE id = $2 AND church_id = $3 RETURNING id`,
        [totalCollected, accountId, req.churchId]
      );
      if (!accRes.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Finance account not found in this church' });
      }
    }

    await writeFinanceAudit(client, req, 'service_collection.created', created[0]?.id || null, null, { count: created.length, totalAmount: totalCollected, serviceType, status: initialStatus, eventId });
    await client.query('COMMIT');
    return res.status(201).json({
      success: true,
      count: created.length,
      totalAmount: totalCollected,
      data: created,
      message: `${serviceLabel} collection recorded (${created.length} categories, total ${totalCollected.toLocaleString()}).`,
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('recordServiceCollection error', { error: err.message });
    return res.status(500).json({ success: false, message: 'Failed to record service collection' });
  } finally {
    client.release();
  }
};

const getFinanceControls = async (req, res) => {
  try {
    const { rows } = await query('SELECT settings FROM churches WHERE id = $1', [req.churchId]);
    return res.json({ success: true, data: { requireApproval: rows[0]?.settings?.finance?.requireApproval === true } });
  } catch (err) {
    logger.error('getFinanceControls failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Failed to load finance controls' });
  }
};

const updateFinanceControls = async (req, res) => {
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT settings FROM churches WHERE id = $1 FOR UPDATE', [req.churchId]);
    const settings = rows[0]?.settings || {};
    const next = { ...settings, finance: { ...(settings.finance || {}), requireApproval: Boolean(req.body.requireApproval) } };
    await client.query('UPDATE churches SET settings = $2, updated_at = NOW() WHERE id = $1', [req.churchId, JSON.stringify(next)]);
    await writeFinanceAudit(client, req, 'finance.approval_policy.updated', null, null, { requireApproval: next.finance.requireApproval });
    await client.query('COMMIT');
    return res.json({ success: true, data: { requireApproval: next.finance.requireApproval } });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('updateFinanceControls failed', { error: err.message });
    return res.status(500).json({ success: false, message: 'Failed to update finance controls' });
  } finally {
    client.release();
  }
};

const approveTransaction = async (req, res) => {
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT * FROM transactions WHERE id = $1 AND church_id = $2 FOR UPDATE', [req.params.id, req.churchId]
    );
    const tx = rows[0];
    if (!tx) { await client.query('ROLLBACK'); return res.status(404).json({ success: false, message: 'Transaction not found' }); }
    if (req.branchId && tx.branch_id !== req.branchId) {
      await client.query('ROLLBACK');
      return res.status(403).json({ success: false, message: 'Transaction is outside your branch' });
    }
    if (tx.status !== 'pending') { await client.query('ROLLBACK'); return res.status(409).json({ success: false, message: 'Only pending transactions can be approved' }); }
    if (tx.recorded_by === req.user.id) { await client.query('ROLLBACK'); return res.status(403).json({ success: false, message: 'A different authorized user must approve this transaction' }); }

    await client.query(
      "UPDATE transactions SET status = 'completed', approved_by = $2, approved_at = NOW(), updated_at = NOW() WHERE id = $1",
      [tx.id, req.user.id]
    );
    if (tx.account_id) {
      const balanceChange = tx.transaction_type === 'income' ? Number(tx.amount) : -Number(tx.amount);
      await client.query('UPDATE finance_accounts SET balance = balance + $1 WHERE id = $2 AND church_id = $3', [balanceChange, tx.account_id, req.churchId]);
    }
    if (tx.transaction_type === 'expense') {
      await syncBudgetSpend(client, { churchId: req.churchId, branchId: tx.branch_id, amount: tx.amount, transactionDate: tx.transaction_date, budgetId: tx.budget_id });
    }
    await writeFinanceAudit(client, req, 'transaction.approved', tx.id, { status: tx.status }, { status: 'completed', amount: tx.amount });
    await client.query('COMMIT');
    return res.json({ success: true, message: 'Transaction approved' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('approveTransaction failed', { error: err.message, id: req.params.id });
    return res.status(500).json({ success: false, message: 'Failed to approve transaction' });
  } finally {
    client.release();
  }
};

const reverseTransaction = async (req, res) => {
  const reason = String(req.body.reason || '').trim();
  if (reason.length < 8 || reason.length > 500) return res.status(400).json({ success: false, message: 'Enter a reversal reason between 8 and 500 characters' });
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT * FROM transactions WHERE id = $1 AND church_id = $2 FOR UPDATE', [req.params.id, req.churchId]
    );
    const tx = rows[0];
    if (!tx) { await client.query('ROLLBACK'); return res.status(404).json({ success: false, message: 'Transaction not found' }); }
    if (req.branchId && tx.branch_id !== req.branchId) {
      await client.query('ROLLBACK');
      return res.status(403).json({ success: false, message: 'Transaction is outside your branch' });
    }
    if (tx.status !== 'completed' || tx.reversal_of || !['income', 'expense'].includes(tx.transaction_type)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ success: false, message: 'Only completed income or expense transactions can be reversed' });
    }

    const reversalId = uuidv4();
    const reversalType = tx.transaction_type === 'income' ? 'expense' : 'income';
    const reference = `REV-${uuidv4()}`;
    await client.query(
      `INSERT INTO transactions (
        id, church_id, branch_id, account_id, category_id, member_id,
        transaction_type, amount, description, reference, payment_method, transaction_date,
        event_id, service_type, budget_id, recorded_by, notes, status, reversal_of, reversal_reason
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'completed',$18,$19)`,
      [reversalId, tx.church_id, tx.branch_id, tx.account_id, tx.category_id, tx.member_id,
        reversalType, tx.amount, `Reversal: ${tx.description || tx.reference}`, reference, tx.payment_method,
        new Date().toISOString().slice(0, 10), tx.event_id, tx.service_type, tx.budget_id,
        req.user.id, reason, tx.id, reason]
    );
    await client.query(
      "UPDATE transactions SET status = 'reversed', reversed_by = $2, reversed_at = NOW(), reversal_reason = $3, updated_at = NOW() WHERE id = $1",
      [tx.id, req.user.id, reason]
    );
    if (tx.account_id) {
      const balanceChange = tx.transaction_type === 'income' ? -Number(tx.amount) : Number(tx.amount);
      await client.query('UPDATE finance_accounts SET balance = balance + $1 WHERE id = $2 AND church_id = $3', [balanceChange, tx.account_id, req.churchId]);
    }
    if (tx.transaction_type === 'expense') {
      const txDate = new Date(tx.transaction_date).toISOString().slice(0, 10);
      await client.query(
        `UPDATE budgets SET spent_amount = GREATEST(COALESCE(spent_amount, 0) - $1, 0), updated_at = NOW()
         WHERE church_id = $2 AND status = 'active' AND start_date <= $3::date AND end_date >= $3::date
           AND (branch_id IS NULL OR branch_id = $4::uuid)
           AND ($5::uuid IS NULL OR id = $5::uuid)`,
        [tx.amount, req.churchId, txDate, tx.branch_id, tx.budget_id]
      );
    }
    await writeFinanceAudit(client, req, 'transaction.reversed', tx.id, { status: tx.status, amount: tx.amount }, { status: 'reversed', reversalId, reason });
    await client.query('COMMIT');
    return res.status(201).json({ success: true, data: { reversalId, reference }, message: 'Reversal recorded in the ledger' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('reverseTransaction failed', { error: err.message, id: req.params.id });
    return res.status(500).json({ success: false, message: 'Failed to reverse transaction' });
  } finally {
    client.release();
  }
};
module.exports = { getTransactions, createTransaction, recordServiceCollection, getFinanceSummary, getAccounts, createAccount, getCategories, createCategory, getFinanceControls, updateFinanceControls, approveTransaction, reverseTransaction };
