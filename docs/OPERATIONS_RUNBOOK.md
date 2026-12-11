# Operations, credential security, and recovery

## Provider credentials

Set `CREDENTIAL_ENCRYPTION_KEY` on the backend host before a church saves provider or payment credentials. Generate a 32-byte key with `openssl rand -hex 32`. Keep it in the host's secret manager and in a separate, access-controlled recovery vault. Do not expose it to the browser or put it in a `VITE_*` variable. Losing this key makes encrypted credentials unreadable.

Production startup fails unless this key is present and valid. The JWT signing keys must each be at least 32 characters and must differ. Keep `EMAIL_PREFERENCE_TOKEN_SECRET` stable (at least 32 characters); it falls back to `JWT_SECRET` when omitted. Database connections made through `DATABASE_URL` use certificate verification by default. For a private CA, set `DB_CA_CERT`; do not disable TLS verification in production.

Existing database secrets remain readable during the rollout. Take a protected database backup, configure the key, then run the one-time migration from the backend directory:

```sh
npm run encrypt:provider-credentials
```

The migration locks and updates all church credential JSON in a single transaction. It can be run again safely. Verify messaging and payment flows in a staging tenant before considering the migration complete.

To rotate the key, set `CREDENTIAL_ENCRYPTION_KEY_OLD` and `CREDENTIAL_ENCRYPTION_KEY_NEW` in a protected maintenance environment, run `npm run rotate:provider-credentials`, update the application host to the new key, then remove the old key after verifying the provider integrations. Keep a recoverable copy of the current key and database backup together in separate secure locations.

## PostgreSQL backup and restore

Install the PostgreSQL client tools compatible with the server version. The scripts create and restore PostgreSQL custom-format dumps:

```sh
DATABASE_URL='postgres://...' BACKUP_DIR=/secure/backups bash ../scripts/backup-postgres.sh
RESTORE_DATABASE_URL='postgres://.../churchos_restore' bash ../scripts/restore-postgres.sh /secure/backups/churchos-YYYYMMDDTHHMMSSZ.dump
```

Schedule the backup script on the database host or a trusted runner (daily is a reasonable starting cadence). Copy encrypted backups to storage outside the application host, restrict read access, and apply a retention policy there. The backup script verifies the dump structure and writes a SHA-256 checksum. The restore script requires an explicitly supplied recovery URL and does not drop existing database objects; restore into a fresh, empty recovery database.

Run a restore drill at least quarterly and after major migrations. Check that `_migrations` is complete, the application can start against the restored database, and representative member, finance, giving, and communications records are present. Treat the credential key as part of the recovery set.

GitHub Actions also runs a scheduled weekly restore drill against disposable PostgreSQL databases. It migrates a source database, inserts sample church/member records, backs it up, restores into a separate empty database, and compares migration and core table row counts. Run it manually after changing backup scripts or restore options.

## Communications delivery

Communication records are persisted as `queued` before the API responds. A worker sends in small batches and records each recipient as sent, failed, or skipped. Failed recipients can be retried by sending the failed communication again. Production requires Redis (`REDIS_URL`) for BullMQ-backed processing and fails closed rather than falling back to the in-process queue. Use one stable Redis service for all replicas with persistence enabled. The `/health` endpoint reports the database and queue state and returns 503 if either is unavailable.

Email broadcasts include an encrypted preferences page link and one-click unsubscribe headers. Set `EMAIL_PREFERENCE_BASE_URL` to the public backend origin if the frontend and API use separate domains. Preference links use `EMAIL_PREFERENCE_TOKEN_SECRET`, falling back to `JWT_SECRET`; keep that key stable so existing links continue working. Email broadcasts go only to contacts with recorded email-update consent or an explicit subscription-center opt-in; unsubscribed, hard-bounced, and complained addresses are skipped. Migration 045 defaults existing contacts to no email-update consent, so churches should record consent before sending bulk email. Resend and SendGrid can report delivered, bounced, and complaint events to `/api/email-webhooks/<church-id>/<provider>`. Add the provider's Resend webhook signing secret or SendGrid signed-event public key in Settings → Messaging, and enable signed webhook delivery at the provider.

## Finance approvals

Church administrators can enable **Second-person approval** from Finance. New transactions then remain pending and do not change balances or reports until a different authorized user approves them. Income and expense reversals create an opposite ledger entry, retain the original record, require a reason, and are audit logged. Approval policy changes and finance lifecycle actions are written to the audit log.

## CI and release checks

The GitHub Actions workflow installs from the root lockfile, runs migrations against disposable PostgreSQL, runs backend and frontend tests, and builds the production frontend. Keep migrations additive and test them on a disposable database before release. Production rollout should include a database backup and a post-deploy health check.

Use this release gate before inviting churches onto a new production environment:

1. Require the CI workflow to pass on the exact commit being released.
2. Apply migrations to staging, then exercise login, tenant separation, member intake, finance approval/reversal, and email/SMS delivery using provider test credentials.
3. Confirm email opt-in, unsubscribe, signed delivery webhooks, and hard-bounce suppression with a controlled test recipient.
4. Restore a recent backup into an isolated database and verify application startup and representative data.
5. Configure production secrets, PostgreSQL TLS, persistent Redis, upload storage, provider domains/signatures, and explicit frontend/custom-domain CORS origins.
6. Deploy, verify `/health` returns 200 with `db: connected` and `queue: ready`, then send one internal test notification before onboarding users.

Do not run the demo seed script in production. Keep the previous application image available for rollback; migrations should remain additive so an application rollback does not require reverting schema changes.

For a replicated deployment, run `npm run migrate --workspace=church-crm-backend` as a one-off release step and set `AUTO_MIGRATE=false` on the API service. The migration runner also takes a PostgreSQL advisory lock so overlapping deploys serialize safely. The Docker Compose deployment now requires explicit database/JWT/encryption secrets, includes a persistent Redis service, and waits for backend health before starting the frontend. Set `CORS_ALLOWED_ORIGINS` to the comma-separated frontend and church custom-domain origins when they are not already listed in `APP_URL`; origins are no longer accepted merely because they use HTTPS. Keep `APP_URL` aligned with the public application origin and `EMAIL_PREFERENCE_BASE_URL` aligned with the public API origin.
