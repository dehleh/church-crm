-- Guided church setup, giving reconciliation, and privacy lifecycle controls.
CREATE TABLE IF NOT EXISTS church_onboarding_steps (
  church_id UUID NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  step_key VARCHAR(40) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'skipped')),
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (church_id, step_key)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_finance_accounts_church_id
  ON finance_accounts(church_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_church_id
  ON transactions(church_id, id);

CREATE TABLE IF NOT EXISTS reconciliation_batches (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  church_id UUID NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  account_id UUID NOT NULL REFERENCES finance_accounts(id) ON DELETE RESTRICT,
  source_file_name VARCHAR(255),
  content_hash CHAR(64) NOT NULL,
  statement_start DATE,
  statement_end DATE,
  status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reconciled', 'void')),
  row_count INT NOT NULL DEFAULT 0 CHECK (row_count >= 0),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reconciled_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reconciled_at TIMESTAMPTZ,
  UNIQUE (church_id, id),
  UNIQUE (church_id, content_hash),
  FOREIGN KEY (church_id, account_id) REFERENCES finance_accounts(church_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS reconciliation_entries (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  church_id UUID NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  batch_id UUID NOT NULL,
  row_number INT NOT NULL CHECK (row_number > 0),
  transaction_date DATE NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  reference VARCHAR(255),
  amount NUMERIC(15,2) NOT NULL CHECK (amount <> 0),
  status VARCHAR(20) NOT NULL DEFAULT 'unmatched' CHECK (status IN ('unmatched', 'matched', 'ignored')),
  matched_transaction_id UUID,
  match_method VARCHAR(20),
  match_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (batch_id, row_number),
  FOREIGN KEY (church_id, batch_id) REFERENCES reconciliation_batches(church_id, id) ON DELETE CASCADE,
  FOREIGN KEY (church_id, matched_transaction_id) REFERENCES transactions(church_id, id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_reconciliation_transaction_once
  ON reconciliation_entries(church_id, matched_transaction_id)
  WHERE status = 'matched' AND matched_transaction_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_reconciliation_batch_status
  ON reconciliation_entries(church_id, batch_id, status);
CREATE INDEX IF NOT EXISTS idx_reconciliation_match_candidates
  ON transactions(church_id, transaction_date, transaction_type, amount)
  WHERE status = 'completed' AND reversal_of IS NULL;

CREATE TABLE IF NOT EXISTS data_retention_policies (
  church_id UUID PRIMARY KEY REFERENCES churches(id) ON DELETE CASCADE,
  inactive_member_days INT CHECK (inactive_member_days BETWEEN 90 AND 3650),
  inactive_visitor_days INT CHECK (inactive_visitor_days BETWEEN 90 AND 3650),
  communications_days INT CHECK (communications_days BETWEEN 90 AND 3650),
  last_run_at TIMESTAMPTZ,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS privacy_requests (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  church_id UUID NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  request_type VARCHAR(30) NOT NULL CHECK (request_type IN ('member_erasure')),
  member_id UUID REFERENCES members(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'rejected', 'completed')),
  requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  review_note TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_privacy_request_open_erasure
  ON privacy_requests(church_id, member_id, request_type)
  WHERE request_type='member_erasure' AND status IN ('requested','approved');

ALTER TABLE members
  ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS retention_anonymized_at TIMESTAMPTZ;
ALTER TABLE first_timers
  ADD COLUMN IF NOT EXISTS retention_anonymized_at TIMESTAMPTZ;

UPDATE members SET deactivated_at = updated_at
WHERE membership_status = 'inactive' AND deactivated_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_members_retention
  ON members(church_id, deactivated_at) WHERE membership_status = 'inactive' AND retention_anonymized_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_first_timers_retention
  ON first_timers(church_id, updated_at) WHERE follow_up_status IN ('inactive', 'converted') AND retention_anonymized_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_communications_retention
  ON communications(church_id, created_at) WHERE status IN ('sent', 'failed');
