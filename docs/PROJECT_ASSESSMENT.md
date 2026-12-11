# ChurchOS end-to-end project assessment

Assessment date: 11 December 2026

## Executive assessment

ChurchOS is a broad, multi-tenant church operations application with a React/Vite frontend, an Express API, PostgreSQL migrations, and deployment paths for Docker, Railway, Render, and Vercel/Supabase. Core flows cover authentication, church administration, members, attendance, finance, giving, communications, member self-service, and platform administration. The codebase has meaningful automated unit and API tests, but this assessment did not execute them or exercise a live deployment.

The messaging integration work is substantially present already. Churches can configure Brevo, Resend, SendGrid (Twilio SendGrid) or SMTP for email in Settings, and Termii, Twilio, or a custom HTTP provider for SMS. WhatsApp has Meta Cloud API, Twilio, and custom webhook options. The Settings page stores credentials through authenticated tenant-scoped API routes and offers a send-test action. Render is a hosting platform rather than a mail delivery provider: deploy the backend there and set platform-level credentials as Render environment variables, or let each church enter its own provider credentials in ChurchOS. Twilio is used for SMS/WhatsApp; its email product is SendGrid.

## Architecture and request flow

- **Frontend:** React 18, Vite, React Router, Tailwind, Axios API clients, role-aware routes and pages.
- **API:** Express, JWT authentication, role authorization, church and branch scoping, validation middleware, Swagger, and centralized error handling.
- **Data:** PostgreSQL with sequential SQL migrations; tenant-owned records generally carry `church_id`.
- **Communications setup:** `Settings.jsx` calls `/api/settings/messaging` to load masked provider configuration, `/api/settings/messaging` to save it, and `/api/settings/messaging/test` to attempt a delivery. The backend reads the tenant's church settings and delegates to email/SMS/WhatsApp services.
- **Email delivery:** `emailService.js` selects Brevo, Resend, SendGrid, or SMTP, normalizes recipients, and has retry/fallback handling for several providers. Bulk Brevo delivery batches recipients and avoids exposing recipient addresses to one another.
- **SMS and WhatsApp delivery:** `smsService.js` supports Twilio, Termii, Meta Cloud API, and configurable HTTP webhooks.
- **Hosting:** Docker Compose and Railway configuration are present. Deployment documentation also describes Render as an API host and Vercel as a frontend host.

## Findings

### Fixed in this assessment

The general `/api/settings` response and the `/api/settings/church` update response returned the full church row. That included messaging credentials nested in `settings` and payment gateway secrets in `payment_settings`. The general Settings screen does not need the messaging object because it loads it from the dedicated masked endpoint. These responses now omit `settings.messaging`, mask payment secret fields, and preserve masked payment values on saves so an unrelated settings update cannot replace a stored secret with mask characters.

The messaging settings response now selects a sensible default email provider from `EMAIL_PROVIDER` and available platform credentials for Brevo, Resend, SendGrid, or SMTP. Previously it always displayed Brevo or SMTP, even when the deployment was configured to use Resend or SendGrid.

### Remaining risks and recommended work

1. **Encrypt provider secrets at rest.** Messaging and payment secrets are still stored in PostgreSQL JSONB as plaintext. Access is now masked at the general settings API boundary, but database backups and privileged database access can still reveal them. Add envelope encryption backed by a deployment-managed key, with a rotation and legacy-secret migration plan.
2. **Expand provider health checks.** Settings currently provides a Brevo account check and a test-delivery action. Resend, SendGrid, SMTP, Twilio, and Termii rely on a real test message for validation; a separate non-delivery credential check would improve diagnosis.
3. **Harden deployment readiness.** Production environment validation should cover required database and JWT secrets and document secure TLS settings, persistent file storage, backups, and the email provider choice for Render/Railway/Docker deployments.
4. **Review messaging operations at scale.** Communications delivery is coupled to API requests. For large audiences, move delivery to the existing queue infrastructure, add per-recipient outcomes, idempotency, rate-limit handling, and durable retry visibility.
5. **Keep documentation aligned with implementation.** The README's table count, migration count, and API feature lists are older than the current source. Refresh setup and deployment documentation, including Render environment-variable setup and church-level provider configuration.
6. **Run a release verification pass.** Execute backend unit/API tests, frontend tests, production build, migration checks against a disposable database, and a provider test-send in a configured staging tenant. No test suite, build, live provider send, or deployment was run for this assessment.

## Provider setup summary

| Use | Providers available in code | How credentials are configured |
|---|---|---|
| Email | Brevo, Resend, SendGrid, SMTP | Church Settings → Messaging, or backend environment variables |
| SMS | Termii, Twilio, custom HTTP API | Church Settings → Messaging, or backend environment variables |
| WhatsApp | Meta Cloud API, Twilio, custom webhook | Church Settings → Messaging |
| Hosting | Render, Railway, Docker; Vercel for frontend | Deploy settings and environment variables on the hosting platform |

Church-level provider credentials remain scoped to that church's settings. Deployment-level variables provide shared platform defaults. For email, configure `EMAIL_PROVIDER` with `BREVO_API_KEY`, `RESEND_API_KEY`, `SENDGRID_API_KEY`, or the SMTP variables as applicable. Never put provider secrets in frontend `VITE_*` variables.