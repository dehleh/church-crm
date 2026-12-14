const { query, getClient } = require('../config/database');
const logger = require('../config/logger');
const { anonymizeMember, anonymizeFirstTimer } = require('./memberAnonymization');

const CHUNK_SIZE = 500;

async function runChunk(client, sql, values) {
  let affected = 0;
  let changed = 0;
  do {
    const result = await client.query(sql, [...values, CHUNK_SIZE]);
    changed = result.rowCount || 0;
    affected += changed;
  } while (changed === CHUNK_SIZE);
  return affected;
}

async function processDataRetention() {
  const { rows: policies } = await query(
    `SELECT church_id FROM data_retention_policies
     WHERE (inactive_member_days IS NOT NULL OR inactive_visitor_days IS NOT NULL OR communications_days IS NOT NULL)
       AND (last_run_at IS NULL OR last_run_at < NOW() - INTERVAL '1 day')`
  );
  let churchesProcessed = 0;
  for (const { church_id: churchId } of policies) {
    const client = await getClient();
    try {
      await client.query('BEGIN');
      const lock = await client.query('SELECT pg_try_advisory_xact_lock(hashtext($1)) AS acquired', [`data-retention:${churchId}`]);
      if (!lock.rows[0]?.acquired) { await client.query('ROLLBACK'); continue; }
      const { rows } = await client.query(
        `SELECT * FROM data_retention_policies WHERE church_id=$1 AND (last_run_at IS NULL OR last_run_at < NOW() - INTERVAL '1 day') FOR UPDATE`, [churchId]
      );
      const policy = rows[0];
      if (!policy) { await client.query('COMMIT'); continue; }

      const affected = { members: 0, visitors: 0, communications: 0 };
      if (policy.inactive_member_days) {
        let expiredMembers;
        do {
          const { rows: chunk } = await client.query(
            `SELECT * FROM members WHERE church_id=$1 AND membership_status='inactive'
             AND deactivated_at < NOW() - make_interval(days => $2::int) AND retention_anonymized_at IS NULL
             ORDER BY deactivated_at LIMIT $3 FOR UPDATE SKIP LOCKED`, [churchId, policy.inactive_member_days, CHUNK_SIZE]
          );
          expiredMembers = chunk.length;
          for (const member of chunk) await anonymizeMember(client, churchId, member);
          affected.members += expiredMembers;
        } while (expiredMembers === CHUNK_SIZE);
      }
      if (policy.inactive_visitor_days) {
        let expiredVisitors;
        do {
          const { rows: chunk } = await client.query(
            `SELECT id FROM first_timers WHERE church_id=$1 AND follow_up_status IN ('inactive','converted')
             AND updated_at < NOW() - make_interval(days => $2::int) AND retention_anonymized_at IS NULL
             ORDER BY updated_at LIMIT $3 FOR UPDATE SKIP LOCKED`, [churchId, policy.inactive_visitor_days, CHUNK_SIZE]
          );
          expiredVisitors = chunk.length;
          for (const visitor of chunk) await anonymizeFirstTimer(client, churchId, visitor.id);
          affected.visitors += expiredVisitors;
        } while (expiredVisitors === CHUNK_SIZE);
      }
      if (policy.communications_days) {
        affected.communications = await runChunk(client,
          `WITH expired AS (
             SELECT id FROM communications WHERE church_id=$1 AND status IN ('sent','failed')
               AND created_at < NOW() - make_interval(days => $2::int) ORDER BY created_at LIMIT $3 FOR UPDATE SKIP LOCKED
           )
           DELETE FROM communications c USING expired WHERE c.id=expired.id AND c.church_id=$1`, [churchId, policy.communications_days]);
      }
      await client.query('UPDATE data_retention_policies SET last_run_at=NOW() WHERE church_id=$1', [churchId]);
      if (affected.members || affected.visitors || affected.communications) {
        await client.query(
          `INSERT INTO audit_logs (church_id,action,resource_type,new_values)
           VALUES ($1,'retention_cleanup_completed','data_retention_policy',$2::jsonb)`, [churchId, JSON.stringify(affected)]
        );
      }
      await client.query('COMMIT');
      churchesProcessed += 1;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      logger.error('Data retention cleanup failed', { churchId, error: err.message });
    } finally { client.release(); }
  }
  return { churchesProcessed };
}

module.exports = { processDataRetention };
