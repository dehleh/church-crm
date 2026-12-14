const crypto = require('crypto');
const { query, getClient } = require('../config/database');
const { v4: uuidv4 } = require('uuid');
const { applyBranchFilter } = require('../utils/branchScope');

const MAX_ROWS = 5000;
const validDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const normalizeRow = (row) => ({
  transactionDate: String(row.transactionDate || row.date || '').trim(),
  description: String(row.description || row.memo || '').trim().slice(0, 2000),
  reference: String(row.reference || row.ref || '').trim().slice(0, 255),
  amount: Number(row.amount),
});

async function listBatches(req, res) {
  const params = [req.churchId];
  let branchFilter = '';
  if (req.branchId) {
    const index = applyBranchFilter(req, 'b.branch_id', [], params, params.length + 1);
    branchFilter = ` AND b.branch_id = $${index - 1}`;
  }
  try {
    const { rows } = await query(
      `SELECT b.*, a.name AS account_name,
        COUNT(e.id)::int AS entries_count,
        COUNT(e.id) FILTER (WHERE e.status = 'matched')::int AS matched_count,
        COUNT(e.id) FILTER (WHERE e.status = 'ignored')::int AS ignored_count,
        COUNT(e.id) FILTER (WHERE e.status = 'unmatched')::int AS unmatched_count
       FROM reconciliation_batches b
       JOIN finance_accounts a ON a.id = b.account_id AND a.church_id = b.church_id
       LEFT JOIN reconciliation_entries e ON e.batch_id = b.id AND e.church_id = b.church_id
       WHERE b.church_id = $1${branchFilter}
       GROUP BY b.id, a.name ORDER BY b.created_at DESC LIMIT 100`, params
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Unable to load reconciliation batches' });
  }
}

async function importStatement(req, res) {
  const { accountId, branchId, fileName, statementStart, statementEnd } = req.body || {};
  if (!accountId || !Array.isArray(req.body?.rows) || req.body.rows.length < 1 || req.body.rows.length > MAX_ROWS) {
    return res.status(400).json({ success: false, message: `Select an account and provide between 1 and ${MAX_ROWS} statement rows` });
  }
  const rows = req.body.rows.map(normalizeRow);
  const invalidRow = rows.findIndex((row) => !validDate(row.transactionDate) || !Number.isFinite(row.amount) || row.amount === 0);
  if (invalidRow !== -1) return res.status(422).json({ success: false, message: `Row ${invalidRow + 1} needs a valid date and non-zero amount` });
  if (statementStart && !validDate(statementStart) || statementEnd && !validDate(statementEnd)) {
    return res.status(422).json({ success: false, message: 'Statement dates must use YYYY-MM-DD format' });
  }
  if (statementStart && statementEnd && statementStart > statementEnd) return res.status(422).json({ success: false, message: 'Statement end date must be on or after the start date' });
  const effectiveBranchId = req.branchId || branchId || null;
  if (req.branchId && branchId && req.branchId !== branchId) return res.status(403).json({ success: false, message: 'Branch scope violation' });
  const hash = crypto.createHash('sha256').update(JSON.stringify({ accountId, effectiveBranchId, rows })).digest('hex');

  const client = await getClient();
  try {
    await client.query('BEGIN');
    const account = await client.query('SELECT id, branch_id FROM finance_accounts WHERE id = $1 AND church_id = $2 FOR SHARE', [accountId, req.churchId]);
    if (!account.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: 'Finance account does not belong to this church' });
    }
    if (account.rows[0].branch_id && effectiveBranchId && account.rows[0].branch_id !== effectiveBranchId) {
      await client.query('ROLLBACK');
      return res.status(403).json({ success: false, message: 'Finance account belongs to a different branch' });
    }
    if (req.branchId && account.rows[0].branch_id && account.rows[0].branch_id !== req.branchId) {
      await client.query('ROLLBACK');
      return res.status(403).json({ success: false, message: 'Finance account is outside your branch' });
    }
    const batchId = uuidv4();
    await client.query(
      `INSERT INTO reconciliation_batches (id,church_id,branch_id,account_id,source_file_name,content_hash,statement_start,statement_end,row_count,created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [batchId, req.churchId, effectiveBranchId || account.rows[0].branch_id, accountId,
        String(fileName || 'Bank statement').slice(0, 255), hash, statementStart || null, statementEnd || null, rows.length, req.user.id]
    );
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      await client.query(
        `INSERT INTO reconciliation_entries (church_id,batch_id,row_number,transaction_date,description,reference,amount)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [req.churchId, batchId, i + 1, row.transactionDate, row.description, row.reference || null, row.amount]
      );
    }
    await client.query(
      `INSERT INTO audit_logs (church_id,user_id,action,resource_type,resource_id,new_values,ip_address,user_agent)
       VALUES ($1,$2,'giving_statement_import','reconciliation_batch',$3,$4::jsonb,$5,$6)`,
      [req.churchId, req.user.id, batchId, JSON.stringify({ rowCount: rows.length, accountId, fileName }), req.ip || null, req.headers?.['user-agent'] || null]
    );
    await client.query('COMMIT');
    return res.status(201).json({ success: true, data: { id: batchId, rowCount: rows.length, status: 'open' } });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.code === '23505') return res.status(409).json({ success: false, message: 'This statement has already been imported for this church and account' });
    return res.status(500).json({ success: false, message: 'Statement import failed' });
  } finally {
    client.release();
  }
}

async function matchSuggestions(churchId, batch, entry) {
  const expectedType = Number(entry.amount) > 0 ? 'income' : 'expense';
  const { rows } = await query(
    `SELECT t.id,t.reference,t.description,t.transaction_date,t.transaction_type,t.amount,t.payment_method
     FROM transactions t
     WHERE t.church_id = $1 AND t.account_id = $2 AND t.status = 'completed' AND t.reversal_of IS NULL
       AND t.transaction_type = $3 AND t.amount = ABS($4::numeric)
       AND t.transaction_date BETWEEN $5::date - 3 AND $5::date + 3
       AND t.branch_id IS NOT DISTINCT FROM $6::uuid
       AND NOT EXISTS (SELECT 1 FROM reconciliation_entries x WHERE x.church_id = $1 AND x.matched_transaction_id = t.id AND x.status = 'matched')
     ORDER BY CASE WHEN NULLIF($7::text,'') IS NOT NULL AND t.reference ILIKE '%' || $7 || '%' THEN 0 ELSE 1 END,
              ABS(t.transaction_date - $5::date), t.created_at DESC LIMIT 5`,
    [churchId, batch.account_id, expectedType, entry.amount, entry.transaction_date, batch.branch_id, entry.reference || '']
  );
  return rows;
}

async function getBatch(req, res) {
  try {
    const { rows: batches } = await query(
      `SELECT b.*, a.name AS account_name FROM reconciliation_batches b
       JOIN finance_accounts a ON a.id = b.account_id AND a.church_id = b.church_id
       WHERE b.id = $1 AND b.church_id = $2`, [req.params.batchId, req.churchId]
    );
    const batch = batches[0];
    if (!batch) return res.status(404).json({ success: false, message: 'Reconciliation batch not found' });
    if (req.branchId && req.branchId !== batch.branch_id) return res.status(403).json({ success: false, message: 'Branch scope violation' });
    const { rows } = await query(
      `SELECT e.*, t.reference AS matched_reference,t.description AS matched_description,
              t.transaction_date AS matched_date,t.amount AS matched_amount,t.transaction_type AS matched_type
       FROM reconciliation_entries e LEFT JOIN transactions t ON t.id = e.matched_transaction_id AND t.church_id = e.church_id
       WHERE e.batch_id = $1 AND e.church_id = $2 ORDER BY e.row_number`, [batch.id, req.churchId]
    );
    const entries = await Promise.all(rows.map(async (entry) => ({
      ...entry,
      suggestions: entry.status === 'unmatched' ? await matchSuggestions(req.churchId, batch, entry) : [],
    })));
    return res.json({ success: true, data: { batch, entries } });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Unable to load reconciliation details' });
  }
}

async function matchEntry(req, res) {
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const { rows: entries } = await client.query(
      `SELECT e.*,b.account_id,b.branch_id,b.status AS batch_status FROM reconciliation_entries e
       JOIN reconciliation_batches b ON b.id=e.batch_id AND b.church_id=e.church_id
       WHERE e.id=$1 AND e.church_id=$2 FOR UPDATE OF e,b`, [req.params.entryId, req.churchId]
    );
    const entry = entries[0];
    if (!entry) { await client.query('ROLLBACK'); return res.status(404).json({ success: false, message: 'Statement row not found' }); }
    if (entry.batch_status !== 'open' || entry.status !== 'unmatched') { await client.query('ROLLBACK'); return res.status(409).json({ success: false, message: 'This row is no longer available to match' }); }
    if (req.branchId && req.branchId !== entry.branch_id) { await client.query('ROLLBACK'); return res.status(403).json({ success: false, message: 'Branch scope violation' }); }
    const expectedType = Number(entry.amount) > 0 ? 'income' : 'expense';
    const transaction = await client.query(
      `SELECT id FROM transactions WHERE id=$1 AND church_id=$2 AND account_id=$3 AND status='completed'
       AND reversal_of IS NULL AND transaction_type=$4 AND amount=ABS($5::numeric)
       AND branch_id IS NOT DISTINCT FROM $6::uuid FOR UPDATE`,
      [req.body.transactionId, req.churchId, entry.account_id, expectedType, entry.amount, entry.branch_id]
    );
    if (!transaction.rows[0]) { await client.query('ROLLBACK'); return res.status(422).json({ success: false, message: 'Choose a completed transaction with the same amount, direction, account, and branch' }); }
    await client.query(
      `UPDATE reconciliation_entries SET status='matched',matched_transaction_id=$3,match_method='manual',match_note=NULL,updated_at=NOW()
       WHERE id=$1 AND church_id=$2`, [entry.id, req.churchId, req.body.transactionId]
    );
    await client.query(
      `INSERT INTO audit_logs (church_id,user_id,action,resource_type,resource_id,new_values,ip_address,user_agent)
       VALUES ($1,$2,'giving_transaction_matched','reconciliation_entry',$3,$4::jsonb,$5,$6)`,
      [req.churchId, req.user.id, entry.id, JSON.stringify({ transactionId: req.body.transactionId }), req.ip || null, req.headers?.['user-agent'] || null]
    );
    await client.query('COMMIT');
    return res.json({ success: true, message: 'Statement row matched' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.code === '23505') return res.status(409).json({ success: false, message: 'That transaction is already reconciled' });
    return res.status(500).json({ success: false, message: 'Unable to match statement row' });
  } finally { client.release(); }
}

async function ignoreEntry(req, res) {
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 5 || reason.length > 500) return res.status(422).json({ success: false, message: 'Provide a reason between 5 and 500 characters' });
  const { rows } = await query(
    `UPDATE reconciliation_entries e SET status='ignored',match_note=$3,updated_at=NOW()
     FROM reconciliation_batches b WHERE e.id=$1 AND e.church_id=$2 AND b.id=e.batch_id AND b.church_id=e.church_id
       AND b.status='open' AND e.status='unmatched' AND b.branch_id IS NOT DISTINCT FROM $4::uuid
     RETURNING e.id`, [req.params.entryId, req.churchId, reason, req.branchId || null]
  );
  if (!rows[0]) return res.status(404).json({ success: false, message: 'Open statement row not found in your branch' });
  await query(
    `INSERT INTO audit_logs (church_id,user_id,action,resource_type,resource_id,new_values,ip_address,user_agent)
     VALUES ($1,$2,'giving_statement_row_ignored','reconciliation_entry',$3,$4::jsonb,$5,$6)`,
    [req.churchId, req.user.id, rows[0].id, JSON.stringify({ reason }), req.ip || null, req.headers?.['user-agent'] || null]
  );
  return res.json({ success: true, message: 'Statement row ignored with reason recorded' });
}

async function completeBatch(req, res) {
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `UPDATE reconciliation_batches b SET status='reconciled',reconciled_by=$3,reconciled_at=NOW()
       WHERE b.id=$1 AND b.church_id=$2 AND b.status='open'
         AND b.branch_id IS NOT DISTINCT FROM $4::uuid
         AND EXISTS (SELECT 1 FROM reconciliation_entries e WHERE e.batch_id=b.id AND e.church_id=b.church_id)
         AND NOT EXISTS (SELECT 1 FROM reconciliation_entries e WHERE e.batch_id=b.id AND e.church_id=b.church_id AND e.status='unmatched')
       RETURNING b.id`, [req.params.batchId, req.churchId, req.user.id, req.branchId || null]
    );
    if (!rows[0]) { await client.query('ROLLBACK'); return res.status(409).json({ success: false, message: 'Match or ignore every statement row before reconciling' }); }
    await client.query(
      `INSERT INTO audit_logs (church_id,user_id,action,resource_type,resource_id,ip_address,user_agent)
       VALUES ($1,$2,'giving_statement_reconciled','reconciliation_batch',$3,$4,$5)`,
      [req.churchId, req.user.id, rows[0].id, req.ip || null, req.headers?.['user-agent'] || null]
    );
    await client.query('COMMIT');
    return res.json({ success: true, message: 'Statement reconciled' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return res.status(500).json({ success: false, message: 'Unable to reconcile statement' });
  } finally { client.release(); }
}

module.exports = { listBatches, importStatement, getBatch, matchEntry, ignoreEntry, completeBatch };
