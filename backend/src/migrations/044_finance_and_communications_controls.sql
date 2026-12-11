-- Finance approval/reversal metadata and durable communication delivery tracking.
ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS budget_id UUID REFERENCES budgets(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reversal_of UUID REFERENCES transactions(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS reversal_reason TEXT,
  ADD COLUMN IF NOT EXISTS reversed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reversed_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_single_reversal
  ON transactions(reversal_of) WHERE reversal_of IS NOT NULL;

ALTER TABLE communications
  ADD COLUMN IF NOT EXISTS failed_count INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_count INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS delivery_attempt INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error TEXT;

CREATE INDEX IF NOT EXISTS idx_communications_queued
  ON communications(status, updated_at) WHERE status IN ('queued', 'sending');

CREATE TABLE IF NOT EXISTS communication_deliveries (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  church_id UUID NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  communication_id UUID NOT NULL REFERENCES communications(id) ON DELETE CASCADE,
  recipient_id UUID,
  status VARCHAR(20) NOT NULL DEFAULT 'queued',
  provider VARCHAR(40),
  error TEXT,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (communication_id, recipient_id)
);

CREATE INDEX IF NOT EXISTS idx_communication_deliveries_status
  ON communication_deliveries(church_id, communication_id, status);
CREATE OR REPLACE FUNCTION enforce_transaction_tenant_scope()
RETURNS trigger AS $$
BEGIN
  IF NEW.branch_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM branches WHERE id = NEW.branch_id AND church_id = NEW.church_id
  ) THEN RAISE EXCEPTION 'Transaction branch must belong to the same church' USING ERRCODE = '23514'; END IF;
  IF NEW.account_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM finance_accounts WHERE id = NEW.account_id AND church_id = NEW.church_id
      AND (branch_id IS NULL OR branch_id = NEW.branch_id)
  ) THEN RAISE EXCEPTION 'Transaction account must belong to the same church and branch' USING ERRCODE = '23514'; END IF;
  IF NEW.category_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM giving_categories WHERE id = NEW.category_id AND church_id = NEW.church_id
      AND (branch_id IS NULL OR branch_id = NEW.branch_id)
  ) THEN RAISE EXCEPTION 'Transaction category must belong to the same church' USING ERRCODE = '23514'; END IF;
  IF NEW.member_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM members WHERE id = NEW.member_id AND church_id = NEW.church_id
      AND (branch_id IS NULL OR branch_id = NEW.branch_id)
  ) THEN RAISE EXCEPTION 'Transaction member must belong to the same church and branch' USING ERRCODE = '23514'; END IF;
  IF NEW.event_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM events WHERE id = NEW.event_id AND church_id = NEW.church_id
      AND (branch_id IS NULL OR branch_id = NEW.branch_id)
  ) THEN RAISE EXCEPTION 'Transaction event must belong to the same church and branch' USING ERRCODE = '23514'; END IF;
  IF NEW.budget_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM budgets WHERE id = NEW.budget_id AND church_id = NEW.church_id
      AND (branch_id IS NULL OR branch_id = NEW.branch_id)
  ) THEN RAISE EXCEPTION 'Transaction budget must belong to the same church and branch' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS transactions_enforce_tenant_scope ON transactions;
CREATE TRIGGER transactions_enforce_tenant_scope
  BEFORE INSERT OR UPDATE OF church_id, branch_id, account_id, category_id, member_id, event_id, budget_id
  ON transactions FOR EACH ROW EXECUTE FUNCTION enforce_transaction_tenant_scope();
