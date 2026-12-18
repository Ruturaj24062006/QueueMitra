-- Migration 005: Queue Delay, Late Rejoin, Grace Timer, Walk-In, Indoor Waiting, Dynamic Categories

-- 1. Officer Queue Delay (Phase 1)
ALTER TABLE queues
  ADD COLUMN IF NOT EXISTS delay_minutes INTEGER NOT NULL DEFAULT 0
  CHECK (delay_minutes >= 0 AND delay_minutes <= 240);

-- 2. Citizen Late Rejoin, Grace Timer, and Officer Walk-In support (Phases 2, 3, 5)
ALTER TABLE tokens
  ALTER COLUMN citizen_user_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS queue_position NUMERIC(12, 4),
  ADD COLUMN IF NOT EXISTS rejoin_count INTEGER NOT NULL DEFAULT 0 CHECK (rejoin_count >= 0),
  ADD COLUMN IF NOT EXISTS rejoined_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS called_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS grace_minutes INTEGER CHECK (grace_minutes IS NULL OR grace_minutes > 0),
  ADD COLUMN IF NOT EXISTS grace_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_walk_in BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS walk_in_name VARCHAR(150),
  ADD COLUMN IF NOT EXISTS walk_in_phone VARCHAR(20);

UPDATE tokens
SET queue_position = token_number
WHERE queue_position IS NULL;

CREATE INDEX IF NOT EXISTS idx_tokens_queue_order
  ON tokens (queue_id, status, COALESCE(queue_position, token_number), token_number);

CREATE INDEX IF NOT EXISTS idx_tokens_grace_expiry
  ON tokens (status, grace_expires_at)
  WHERE grace_expires_at IS NOT NULL;

-- 3. Indoor Waiting Flag on Facilities (Phase 6)
ALTER TABLE facilities
  ADD COLUMN IF NOT EXISTS has_indoor_waiting BOOLEAN NOT NULL DEFAULT FALSE;

-- 4. Dynamic Service Categories (Phase 7)
CREATE TABLE IF NOT EXISTS service_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(50) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL UNIQUE,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_service_categories_updated_at
  BEFORE UPDATE ON service_categories
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

INSERT INTO service_categories (code, name, description, is_active)
VALUES
  ('RATION_SHOP', 'Ration Distribution Shops', 'Public food & grain distribution centres', TRUE),
  ('HOSPITAL', 'Government Hospitals', 'Public clinics, OPDs, and hospitals', TRUE),
  ('GOVERNMENT_OFFICE', 'Municipal & Government Offices', 'Tehsil, municipal, and certificate offices', TRUE),
  ('RTO', 'RTO Offices', 'Regional Transport Offices for licenses and vehicle registration', TRUE),
  ('SERVICE_CENTER', 'Government Service Centres', 'Citizen e-governance and utility centres', TRUE),
  ('OTHER', 'Other Public Services', 'Other participating public service facilities', TRUE)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE facilities
  ALTER COLUMN category TYPE VARCHAR(50);

ALTER TABLE facilities
  DROP CONSTRAINT IF EXISTS facilities_category_check;
