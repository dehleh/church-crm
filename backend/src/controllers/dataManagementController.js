const { once } = require('events');
const { query, getClient } = require('../config/database');
const { v4: uuidv4 } = require('uuid');
const { anonymizeMember } = require('../services/memberAnonymization');

const retentionValue = (value) => value === null || value === '' || value === undefined ? null : Number(value);
const isValidRetention = (value) => value === null || (Number.isInteger(value) && value >= 90 && value <= 3650);
const SECRET_KEY = /(password|secret|token|api.?key|credential|auth.?key)/i;
function removeSecrets(value) {
  if (Array.isArray(value)) return value.map(removeSecrets);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !SECRET_KEY.test(key)).map(([key, child]) => [key, removeSecrets(child)]));
}

const quoteIdentifier = (value) => `"${String(value).replace(/"/g, '""')}"`;

function tenantScopePaths(tableName, tableAlias, tenantTables, foreignKeys, visited = [tableName]) {
  const paths = [];
  for (const key of foreignKeys.filter((item) => item.childTable === tableName)) {
    if (visited.includes(key.parentTable)) continue;
    const parentAlias = `p${visited.length - 1}`;
    const edge = { ...key, childAlias: tableAlias, parentAlias };
    if (tenantTables.has(key.parentTable)) paths.push([edge]);
    else {
      const parentPaths = tenantScopePaths(key.parentTable, parentAlias, tenantTables, foreignKeys, [...visited, key.parentTable]);
      for (const parentPath of parentPaths) paths.push([edge, ...parentPath]);
    }
  }
  return paths;
}

function scopedExistsSql(path) {
  const first = path[0];
  const from = [`public.${quoteIdentifier(first.parentTable)} ${first.parentAlias}`];
  const conditions = [];
  for (let index = 0; index < path.length; index += 1) {
    const edge = path[index];
    const join = edge.pairs.map(({ childColumn, parentColumn }) =>
      `${edge.childAlias}.${quoteIdentifier(childColumn)}=${edge.parentAlias}.${quoteIdentifier(parentColumn)}`
    ).join(' AND ');
    if (index === 0) conditions.push(join);
    else from.push(`JOIN public.${quoteIdentifier(edge.parentTable)} ${edge.parentAlias} ON ${join}`);
  }
  const tenantAlias = path[path.length - 1].parentAlias;
  conditions.push(`${tenantAlias}.church_id=$1`);
  return `EXISTS (SELECT 1 FROM ${from.join(' ')} WHERE ${conditions.join(' AND ')})`;
}

async function getRetention(req, res) {
  try {
    const { rows } = await query('SELECT * FROM data_retention_policies WHERE church_id=$1', [req.churchId]);
    const policy = rows[0] || { inactive_member_days: null, inactive_visitor_days: null, communications_days: null };
    const [members, visitors, communications] = await Promise.all([
      query(`SELECT COUNT(*)::int AS count FROM members WHERE church_id=$1 AND membership_status='inactive'
        AND retention_anonymized_at IS NULL AND $2::int IS NOT NULL AND deactivated_at < NOW() - ($2::text || ' days')::interval`, [req.churchId, policy.inactive_member_days]),
      query(`SELECT COUNT(*)::int AS count FROM first_timers WHERE church_id=$1 AND follow_up_status IN ('inactive','converted')
        AND retention_anonymized_at IS NULL AND $2::int IS NOT NULL AND updated_at < NOW() - ($2::text || ' days')::interval`, [req.churchId, policy.inactive_visitor_days]),
      query(`SELECT COUNT(*)::int AS count FROM communications WHERE church_id=$1 AND status IN ('sent','failed')
        AND $2::int IS NOT NULL AND created_at < NOW() - ($2::text || ' days')::interval`, [req.churchId, policy.communications_days]),
    ]);
    return res.json({ success: true, data: {
      policy,
      eligible: { inactiveMembers: members.rows[0].count, inactiveVisitors: visitors.rows[0].count, communications: communications.rows[0].count },
    } });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Unable to load data retention settings' });
  }
}

async function updateRetention(req, res) {
  const values = {
    inactiveMemberDays: retentionValue(req.body?.inactiveMemberDays),
    inactiveVisitorDays: retentionValue(req.body?.inactiveVisitorDays),
    communicationsDays: retentionValue(req.body?.communicationsDays),
  };
  if (Object.values(values).some((value) => !isValidRetention(value))) {
    return res.status(422).json({ success: false, message: 'Retention periods must be blank or between 90 and 3,650 days' });
  }
  try {
    await query(
      `INSERT INTO data_retention_policies (church_id,inactive_member_days,inactive_visitor_days,communications_days,updated_by,updated_at)
       VALUES ($1,$2,$3,$4,$5,NOW()) ON CONFLICT (church_id) DO UPDATE SET
       inactive_member_days=EXCLUDED.inactive_member_days,inactive_visitor_days=EXCLUDED.inactive_visitor_days,
       communications_days=EXCLUDED.communications_days,updated_by=EXCLUDED.updated_by,updated_at=NOW()`,
      [req.churchId, values.inactiveMemberDays, values.inactiveVisitorDays, values.communicationsDays, req.user.id]
    );
    await query(
      `INSERT INTO audit_logs (church_id,user_id,action,resource_type,new_values,ip_address,user_agent)
       VALUES ($1,$2,'retention_policy_updated','data_retention_policy',$3::jsonb,$4,$5)`,
      [req.churchId, req.user.id, JSON.stringify(values), req.ip || null, req.headers?.['user-agent'] || null]
    );
    return getRetention(req, res);
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Unable to save data retention settings' });
  }
}

async function exportChurchData(req, res) {
  const client = await getClient();
  try {
    await query(
      `INSERT INTO audit_logs (church_id,user_id,action,resource_type,new_values,ip_address,user_agent)
       VALUES ($1,$2,'church_data_exported','church_export',$3::jsonb,$4,$5)`,
      [req.churchId, req.user.id, JSON.stringify({ format: 'json' }), req.ip || null, req.headers?.['user-agent'] || null]
    );
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const churchResult = await client.query(
      `SELECT id,name,slug,address,city,state,country,phone,email,website,denomination,founded_year,timezone,currency,created_at,updated_at
       FROM churches WHERE id=$1`, [req.churchId]
    );
    if (!churchResult.rows[0]) { await client.query('ROLLBACK'); return res.status(404).json({ success: false, message: 'Church not found' }); }
    const [tableResult, fkResult] = await Promise.all([
      client.query(
        `SELECT t.table_name, BOOL_OR(c.column_name='church_id') AS has_church_id
         FROM information_schema.tables t LEFT JOIN information_schema.columns c
           ON c.table_schema=t.table_schema AND c.table_name=t.table_name
         WHERE t.table_schema='public' AND t.table_type='BASE TABLE'
         GROUP BY t.table_name ORDER BY t.table_name`
      ),
      client.query(
        `SELECT child.relname AS child_table,parent.relname AS parent_table,con.conname,
                child_col.attname AS child_column,parent_col.attname AS parent_column,child_key.ordinality
         FROM pg_constraint con
         JOIN pg_class child ON child.oid=con.conrelid
         JOIN pg_namespace child_ns ON child_ns.oid=child.relnamespace
         JOIN pg_class parent ON parent.oid=con.confrelid
         JOIN pg_namespace parent_ns ON parent_ns.oid=parent.relnamespace
         JOIN LATERAL unnest(con.conkey) WITH ORDINALITY child_key(attnum,ordinality) ON TRUE
         JOIN LATERAL unnest(con.confkey) WITH ORDINALITY parent_key(attnum,ordinality) ON parent_key.ordinality=child_key.ordinality
         JOIN pg_attribute child_col ON child_col.attrelid=child.oid AND child_col.attnum=child_key.attnum
         JOIN pg_attribute parent_col ON parent_col.attrelid=parent.oid AND parent_col.attnum=parent_key.attnum
         WHERE con.contype='f' AND child_ns.nspname='public' AND parent_ns.nspname='public'
         ORDER BY con.conname,child_key.ordinality`
      ),
    ]);
    const tableMeta = tableResult.rows.filter((row) => row.table_name !== '_migrations');
    const tenantTables = new Set(tableMeta.filter((row) => row.has_church_id).map((row) => row.table_name));
    const fkGroups = new Map();
    for (const row of fkResult.rows) {
      const key = `${row.child_table}:${row.conname}`;
      const existing = fkGroups.get(key) || { childTable: row.child_table, parentTable: row.parent_table, pairs: [] };
      existing.pairs.push({ childColumn: row.child_column, parentColumn: row.parent_column });
      fkGroups.set(key, existing);
    }
    const foreignKeys = [...fkGroups.values()];
    const tables = tableMeta.map((row) => {
      if (row.has_church_id) return { table_name: row.table_name, scopeSql: 'church_id=$1' };
      const paths = tenantScopePaths(row.table_name, 't', tenantTables, foreignKeys);
      if (!paths.length) return null;
      return { table_name: row.table_name, scopeSql: paths.map(scopedExistsSql).join(' OR ') };
    }).filter(Boolean);
    const slug = String(churchResult.rows[0].slug || 'church').replace(/[^a-z0-9-]/gi, '-');
    res.status(200);
    res.set({
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${slug}-data-export-${new Date().toISOString().slice(0, 10)}.json"`,
      'Cache-Control': 'no-store',
    });
    const write = async (chunk) => {
      if (!res.write(chunk)) await once(res, 'drain');
    };
    const header = JSON.stringify({ exportedAt: new Date().toISOString(), church: removeSecrets(churchResult.rows[0]), tables: {} });
    await write(header.slice(0, -2) + '{');
    // Stream each tenant table in bounded pages.
    for (let index = 0; index < tables.length; index += 1) {
      const { table_name: table, scopeSql } = tables[index];
      const quoted = quoteIdentifier(table);
      if (index > 0) await write(',');
      await write(`${JSON.stringify(table)}:[`);
      let offset = 0;
      let first = true;
      while (true) {
        const { rows } = await client.query(`SELECT * FROM public.${quoted} t WHERE ${scopeSql} LIMIT 500 OFFSET $2`, [req.churchId, offset]);
        for (const row of rows) {
          if (!first) await write(',');
          await write(JSON.stringify(removeSecrets(row)));
          first = false;
        }
        offset += rows.length;
        if (rows.length < 500) break;
      }
      await write(']');
    }
    await client.query('COMMIT');
    await write('}}');
    return res.end();
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (res.headersSent) return res.destroy(err);
    return res.status(500).json({ success: false, message: 'Church data export failed' });
  } finally { client.release(); }
}

async function listPrivacyRequests(req, res) {
  try {
    const { rows } = await query(
      `SELECT r.*,m.first_name,m.last_name,m.member_number,
              requester.first_name AS requester_first_name,requester.last_name AS requester_last_name,
              reviewer.first_name AS reviewer_first_name,reviewer.last_name AS reviewer_last_name
       FROM privacy_requests r LEFT JOIN members m ON m.id=r.member_id AND m.church_id=r.church_id
       LEFT JOIN users requester ON requester.id=r.requested_by AND requester.church_id=r.church_id
       LEFT JOIN users reviewer ON reviewer.id=r.reviewed_by AND reviewer.church_id=r.church_id
       WHERE r.church_id=$1 ORDER BY r.requested_at DESC LIMIT 100`, [req.churchId]
    );
    return res.json({ success: true, data: rows });
  } catch (err) { return res.status(500).json({ success: false, message: 'Unable to load privacy requests' }); }
}

async function requestMemberErasure(req, res) {
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 8 || reason.length > 1000) return res.status(422).json({ success: false, message: 'Explain the erasure request in 8 to 1,000 characters' });
  try {
    const member = await query('SELECT id FROM members WHERE id=$1 AND church_id=$2', [req.params.memberId, req.churchId]);
    if (!member.rows[0]) return res.status(404).json({ success: false, message: 'Member not found in this church' });
    const duplicate = await query(
      `SELECT id FROM privacy_requests WHERE church_id=$1 AND member_id=$2 AND request_type='member_erasure' AND status IN ('requested','approved')`,
      [req.churchId, req.params.memberId]
    );
    if (duplicate.rows[0]) return res.status(409).json({ success: false, message: 'An erasure request is already open for this member' });
    const { rows } = await query(
      `INSERT INTO privacy_requests (id,church_id,request_type,member_id,reason,requested_by)
       VALUES ($1,$2,'member_erasure',$3,$4,$5) RETURNING *`,
      [uuidv4(), req.churchId, req.params.memberId, reason, req.user.id]
    );
    await query(
      `INSERT INTO audit_logs (church_id,user_id,action,resource_type,resource_id,new_values,ip_address,user_agent)
       VALUES ($1,$2,'member_erasure_requested','privacy_request',$3,$4::jsonb,$5,$6)`,
      [req.churchId, req.user.id, rows[0].id, JSON.stringify({ memberId: req.params.memberId }), req.ip || null, req.headers?.['user-agent'] || null]
    );
    return res.status(201).json({ success: true, data: rows[0], message: 'A second church administrator must review this request' });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ success: false, message: 'An erasure request is already open for this member' });
    return res.status(500).json({ success: false, message: 'Unable to create erasure request' });
  }
}

async function reviewPrivacyRequest(req, res) {
  const { decision } = req.body || {};
  const note = String(req.body?.note || '').trim();
  if (!['approve', 'reject'].includes(decision) || note.length < 5 || note.length > 1000) {
    return res.status(422).json({ success: false, message: 'Choose approve or reject and provide a review note of 5 to 1,000 characters' });
  }
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT * FROM privacy_requests WHERE id=$1 AND church_id=$2 FOR UPDATE`, [req.params.requestId, req.churchId]
    );
    const request = rows[0];
    if (!request) { await client.query('ROLLBACK'); return res.status(404).json({ success: false, message: 'Privacy request not found' }); }
    if (request.status !== 'requested') { await client.query('ROLLBACK'); return res.status(409).json({ success: false, message: 'This privacy request was already reviewed' }); }
    if (request.requested_by === req.user.id) { await client.query('ROLLBACK'); return res.status(403).json({ success: false, message: 'A different administrator must review this request' }); }
    if (decision === 'approve') {
      const { rows: members } = await client.query('SELECT * FROM members WHERE id=$1 AND church_id=$2 FOR UPDATE', [request.member_id, req.churchId]);
      const member = members[0];
      if (!member) { await client.query('ROLLBACK'); return res.status(409).json({ success: false, message: 'The requested member record no longer exists' }); }
      await anonymizeMember(client, req.churchId, member);
    }
    const status = decision === 'approve' ? 'completed' : 'rejected';
    await client.query(
      `UPDATE privacy_requests SET status=$3,reviewed_by=$4,reviewed_at=NOW(),completed_at=CASE WHEN $3='completed' THEN NOW() ELSE NULL END,review_note=$5
       WHERE id=$1 AND church_id=$2`, [request.id, req.churchId, status, req.user.id, note]
    );
    await client.query(
      `INSERT INTO audit_logs (church_id,user_id,action,resource_type,resource_id,new_values,ip_address,user_agent)
       VALUES ($1,$2,$3,'privacy_request',$4,$5::jsonb,$6,$7)`,
      [req.churchId, req.user.id, decision === 'approve' ? 'member_erasure_completed' : 'member_erasure_rejected', request.id,
        JSON.stringify({ memberId: request.member_id, note }), req.ip || null, req.headers?.['user-agent'] || null]
    );
    await client.query('COMMIT');
    return res.json({ success: true, message: decision === 'approve' ? 'Member PII was anonymized; financial and audit references were retained' : 'Erasure request rejected' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return res.status(500).json({ success: false, message: 'Unable to review privacy request' });
  } finally { client.release(); }
}

module.exports = { getRetention, updateRetention, exportChurchData, listPrivacyRequests, requestMemberErasure, reviewPrivacyRequest };
