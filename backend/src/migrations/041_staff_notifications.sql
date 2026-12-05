-- ============================================================
-- Migration 041: Staff Notifications for Financial Team & Pastorate
-- Alerts on Budgets, Requisitions, and Purchase Orders
-- ============================================================

CREATE TABLE IF NOT EXISTS staff_notifications (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  church_id UUID NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type VARCHAR(60) NOT NULL,                 -- budget_submitted | requisition_raised | purchase_order_raised
  title VARCHAR(255) NOT NULL,
  message TEXT NOT NULL,
  entity_type VARCHAR(50),                   -- budget | requisition | purchase_request
  entity_id UUID,
  action_url VARCHAR(255) DEFAULT '/procurement',
  is_read BOOLEAN DEFAULT false,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_staff_notifications_user_unread
  ON staff_notifications(user_id, is_read, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_staff_notifications_church
  ON staff_notifications(church_id, created_at DESC);
