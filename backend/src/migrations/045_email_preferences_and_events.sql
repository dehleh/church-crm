CREATE TABLE IF NOT EXISTS email_preferences (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  church_id UUID NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  email_normalized VARCHAR(320) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'subscribed' CHECK (status IN ('subscribed', 'unsubscribed')),
  consent_source VARCHAR(40) NOT NULL DEFAULT 'legacy_default',
  consent_at TIMESTAMPTZ,
  unsubscribed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (church_id, email_normalized)
);

ALTER TABLE members
  ADD COLUMN IF NOT EXISTS email_marketing_consent BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS email_marketing_consent_at TIMESTAMPTZ;
ALTER TABLE first_timers
  ADD COLUMN IF NOT EXISTS email_marketing_consent BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS email_marketing_consent_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS email_suppressions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  church_id UUID NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  email_normalized VARCHAR(320) NOT NULL,
  reason VARCHAR(30) NOT NULL CHECK (reason IN ('hard_bounce', 'complaint', 'manual')),
  source VARCHAR(40) NOT NULL,
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (church_id, email_normalized)
);

ALTER TABLE communication_deliveries
  ADD COLUMN IF NOT EXISTS recipient_email VARCHAR(320),
  ADD COLUMN IF NOT EXISTS provider_message_id VARCHAR(255),
  ADD COLUMN IF NOT EXISTS provider_status VARCHAR(40);

CREATE INDEX IF NOT EXISTS idx_email_preferences_status
  ON email_preferences(church_id, status, email_normalized);
CREATE INDEX IF NOT EXISTS idx_members_email_marketing_consent
  ON members(church_id, email_marketing_consent) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_first_timers_email_marketing_consent
  ON first_timers(church_id, email_marketing_consent) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_email_suppressions_lookup
  ON email_suppressions(church_id, email_normalized);
CREATE INDEX IF NOT EXISTS idx_communication_deliveries_provider_message
  ON communication_deliveries(church_id, provider, provider_message_id)
  WHERE provider_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_communication_deliveries_recipient_email
  ON communication_deliveries(church_id, lower(recipient_email), created_at DESC)
  WHERE recipient_email IS NOT NULL;
