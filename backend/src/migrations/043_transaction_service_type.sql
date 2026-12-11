-- ============================================================
-- 043: Track Sunday & Midweek Service Income Breakdown
-- ============================================================

ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS service_type VARCHAR(30);

CREATE INDEX IF NOT EXISTS idx_transactions_church_service_type
  ON transactions(church_id, service_type, transaction_date DESC);
