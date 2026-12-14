async function anonymizeFirstTimer(client, churchId, visitorId) {
  await client.query(
    `UPDATE prayer_requests SET first_timer_id=NULL,requester_name='Former visitor',
     request='Personal details removed',response_notes=NULL,updated_at=NOW()
     WHERE church_id=$1 AND first_timer_id=$2`, [churchId, visitorId]
  );
  await client.query(
    `UPDATE counseling_sessions SET first_timer_id=NULL,requester_name='Former visitor',notes=NULL,counselor_notes=NULL,updated_at=NOW()
     WHERE church_id=$1 AND first_timer_id=$2`, [churchId, visitorId]
  );
  await client.query(
    `UPDATE welfare_applications SET first_timer_id=NULL,applicant_name='Former visitor',reason='Personal details removed',review_notes=NULL,updated_at=NOW()
     WHERE church_id=$1 AND first_timer_id=$2`, [churchId, visitorId]
  );
  await client.query(
    `UPDATE follow_ups SET first_timer_id=NULL,notes=NULL,outcome=NULL,updated_at=NOW()
     WHERE church_id=$1 AND first_timer_id=$2`, [churchId, visitorId]
  );
  await client.query(
    `UPDATE first_timers SET first_name='Former',last_name='Visitor',email=NULL,phone=NULL,address=NULL,gender=NULL,date_of_birth=NULL,
     follow_up_notes=NULL,prayer_request=NULL,email_marketing_consent=false,email_marketing_consent_at=NULL,
     retention_anonymized_at=NOW(),updated_at=NOW() WHERE church_id=$1 AND id=$2`, [churchId, visitorId]
  );
}

async function anonymizeMember(client, churchId, member) {
  const memberId = member.id;
  const email = String(member.email || '').trim().toLowerCase();
  if (email) {
    await client.query(
      `INSERT INTO email_preferences (church_id,email_normalized,status,consent_source,unsubscribed_at)
       VALUES ($1,$2,'unsubscribed','privacy_erasure',NOW()) ON CONFLICT (church_id,email_normalized) DO UPDATE SET
       status='unsubscribed',consent_source='privacy_erasure',unsubscribed_at=NOW(),updated_at=NOW()`, [churchId, email]
    );
    await client.query(
      `INSERT INTO email_suppressions (church_id,email_normalized,reason,source,detail)
       VALUES ($1,$2,'manual','privacy_erasure','Retained only to honor the data subject erasure and email suppression request')
       ON CONFLICT (church_id,email_normalized) DO UPDATE SET reason='manual',source='privacy_erasure',detail=EXCLUDED.detail,created_at=NOW()`,
      [churchId, email]
    );
  }

  const { rows: virtualAccounts } = await client.query(
    'SELECT account_number FROM member_virtual_accounts WHERE church_id=$1 AND member_id=$2', [churchId, memberId]
  );
  const accountNumbers = virtualAccounts.map((row) => row.account_number).filter(Boolean);
  if (accountNumbers.length) {
    await client.query('UPDATE transactions SET virtual_account_number=NULL WHERE church_id=$1 AND virtual_account_number=ANY($2::varchar[])', [churchId, accountNumbers]);
    await client.query('DELETE FROM member_virtual_accounts WHERE church_id=$1 AND member_id=$2', [churchId, memberId]);
  }
  const { rows: financeTransactions } = await client.query('SELECT id FROM transactions WHERE church_id=$1 AND member_id=$2', [churchId, memberId]);
  const financeTransactionIds = financeTransactions.map((row) => row.id);
  if (financeTransactionIds.length) {
    await client.query(
      `UPDATE transactions SET description='Member giving (personal details removed)',notes=NULL,virtual_account_number=NULL
       WHERE church_id=$1 AND id=ANY($2::uuid[])`, [churchId, financeTransactionIds]
    );
    await client.query(
      `UPDATE audit_logs SET old_values='{"redacted":true}'::jsonb,new_values='{"redacted":true}'::jsonb
       WHERE church_id=$1 AND resource_type='transaction' AND resource_id=ANY($2::uuid[])`, [churchId, financeTransactionIds]
    );
  }

  const { rows: linkedUsers } = await client.query('SELECT id FROM users WHERE church_id=$1 AND member_id=$2', [churchId, memberId]);
  const linkedUserIds = linkedUsers.map((row) => row.id);
  if (linkedUserIds.length) {
    await client.query(
      `UPDATE users SET first_name='Former',last_name='Member',email='erased+' || id::text || '@deleted.invalid',phone=NULL,
       password_hash='!erased-' || id::text,is_active=false,refresh_token=NULL,password_reset_token=NULL,password_reset_expires=NULL,
       two_factor_enabled=false,two_factor_secret=NULL,two_factor_backup_codes='[]'::jsonb,two_factor_temp_secret=NULL,updated_at=NOW()
       WHERE church_id=$1 AND id=ANY($2::uuid[])`, [churchId, linkedUserIds]
    );
    await client.query(
      `UPDATE church_audit_logs SET actor_name='Former member',actor_email=NULL
       WHERE church_id=$1 AND actor_user_id=ANY($2::uuid[])`, [churchId, linkedUserIds]
    ).catch(() => {});
    await client.query(
      `UPDATE audit_logs SET old_values='{"redacted":true}'::jsonb,new_values='{"redacted":true}'::jsonb
       WHERE church_id=$1 AND user_id=ANY($2::uuid[]) AND resource_type='member' AND resource_id=$3`,
      [churchId, linkedUserIds, memberId]
    );
  }

  await client.query('DELETE FROM member_push_subscriptions WHERE church_id=$1 AND member_id=$2', [churchId, memberId]);
  await client.query('DELETE FROM member_notification_preferences WHERE church_id=$1 AND member_id=$2', [churchId, memberId]);
  await client.query(
    `UPDATE online_giving_transactions SET donor_name=NULL,donor_email=NULL,donor_phone=NULL,member_id=NULL,notes=NULL,metadata='{}'::jsonb,updated_at=NOW()
     WHERE church_id=$1 AND member_id=$2`, [churchId, memberId]
  );
  await client.query(
    `UPDATE prayer_requests SET member_id=NULL,requester_name='Former member',request='Personal details removed at subject request',response_notes=NULL,updated_at=NOW()
     WHERE church_id=$1 AND member_id=$2`, [churchId, memberId]
  );
  await client.query(
    `UPDATE counseling_sessions SET member_id=NULL,requester_name=NULL,notes=NULL,counselor_notes=NULL,updated_at=NOW()
     WHERE church_id=$1 AND member_id=$2`, [churchId, memberId]
  );
  await client.query(
    `UPDATE welfare_applications SET member_id=NULL,applicant_name='Former member',reason='Personal details removed at subject request',review_notes=NULL,updated_at=NOW()
     WHERE church_id=$1 AND member_id=$2`, [churchId, memberId]
  );
  await client.query(
    `UPDATE follow_ups SET member_id=NULL,notes=NULL,outcome=NULL,updated_at=NOW() WHERE church_id=$1 AND member_id=$2`, [churchId, memberId]
  );
  await client.query(
    `UPDATE pastoral_appointments SET title='Pastoral meeting',notes=NULL,status='cancelled',updated_at=NOW()
     WHERE church_id=$1 AND member_id=$2`, [churchId, memberId]
  );
  const { rows: visitors } = await client.query('SELECT id FROM first_timers WHERE church_id=$1 AND member_id=$2', [churchId, memberId]);
  for (const visitor of visitors) await anonymizeFirstTimer(client, churchId, visitor.id);
  await client.query(
    `UPDATE child_check_ins SET child_name='Former member',allergies_medical=NULL,notes=NULL
     WHERE church_id=$1 AND child_member_id=$2`, [churchId, memberId]
  );
  await client.query(
    `UPDATE child_check_ins SET parent_name='Former member',parent_phone=NULL,pickup_person_name=NULL
     WHERE church_id=$1 AND parent_member_id=$2`, [churchId, memberId]
  );
  await client.query(
    `UPDATE audit_logs SET old_values='{"redacted":true}'::jsonb,new_values='{"redacted":true}'::jsonb
     WHERE church_id=$1 AND resource_type='member' AND resource_id=$2`, [churchId, memberId]
  );
  await client.query(
    `UPDATE members SET member_number='ANON-' || id::text,first_name='Former',last_name='Member',middle_name=NULL,email=NULL,phone=NULL,
     phone_alt=NULL,date_of_birth=NULL,gender=NULL,marital_status=NULL,wedding_anniversary_date=NULL,address=NULL,city=NULL,state=NULL,country=NULL,occupation=NULL,
     employer=NULL,profile_photo_url=NULL,membership_status='inactive',join_date=NULL,baptism_date=NULL,water_baptized=false,
     holy_ghost_baptized=false,salvation_date=NULL,next_of_kin_name=NULL,next_of_kin_phone=NULL,next_of_kin_relationship=NULL,notes=NULL,
     spouse_id=NULL,spouse_name=NULL,spouse_phone=NULL,family_id=id,family_role=NULL,
     custom_fields='{}'::jsonb,email_marketing_consent=false,email_marketing_consent_at=NULL,deactivated_at=COALESCE(deactivated_at,NOW()),
     retention_anonymized_at=NOW(),updated_at=NOW() WHERE id=$1 AND church_id=$2`, [memberId, churchId]
  );
}

module.exports = { anonymizeMember, anonymizeFirstTimer };
