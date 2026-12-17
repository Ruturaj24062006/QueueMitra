-- QueueMitra Initial PostgreSQL 16 Schema
-- Authentication is handled by Amazon Cognito; users.cognito_sub stores the Cognito sub.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Trigger helper to automatically maintain updated_at columns
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- A. users
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cognito_sub VARCHAR(128) NOT NULL UNIQUE,
  full_name VARCHAR(150) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  phone VARCHAR(20),
  role VARCHAR(20) NOT NULL CHECK (role IN ('ADMIN', 'OFFICER', 'CITIZEN')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- B. facilities
CREATE TABLE facilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(200) NOT NULL,
  category VARCHAR(30) NOT NULL CHECK (
    category IN ('RATION_SHOP', 'HOSPITAL', 'GOVERNMENT_OFFICE', 'RTO', 'SERVICE_CENTER', 'OTHER')
  ),
  description TEXT,
  address TEXT NOT NULL,
  city VARCHAR(100) NOT NULL,
  state VARCHAR(100) NOT NULL,
  postal_code VARCHAR(20) NOT NULL,
  latitude NUMERIC(9, 6),
  longitude NUMERIC(9, 6),
  approval_status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (
    approval_status IN ('PENDING', 'APPROVED', 'REJECTED')
  ),
  operating_status VARCHAR(20) NOT NULL DEFAULT 'CLOSED' CHECK (
    operating_status IN ('OPEN', 'CLOSED', 'PAUSED')
  ),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_facilities_name_city UNIQUE (name, city)
);

CREATE INDEX idx_facilities_city_approval ON facilities (city, approval_status);
CREATE INDEX idx_facilities_category_approval ON facilities (category, approval_status);

CREATE TRIGGER trg_facilities_updated_at
  BEFORE UPDATE ON facilities
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- C. facility_officers
CREATE TABLE facility_officers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  officer_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Prevent duplicate active assignments for the same facility & officer
CREATE UNIQUE INDEX uq_facility_officers_active
  ON facility_officers (facility_id, officer_user_id)
  WHERE status = 'ACTIVE';

CREATE INDEX idx_facility_officers_officer ON facility_officers (officer_user_id, status);

-- D. services
CREATE TABLE services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  name VARCHAR(150) NOT NULL,
  description TEXT,
  average_service_minutes INTEGER NOT NULL CHECK (average_service_minutes > 0),
  daily_capacity INTEGER NOT NULL CHECK (daily_capacity > 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_services_facility_name UNIQUE (facility_id, name)
);

CREATE INDEX idx_services_facility_active ON services (facility_id, is_active);

CREATE TRIGGER trg_services_updated_at
  BEFORE UPDATE ON services
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- E. queues
CREATE TABLE queues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE RESTRICT,
  queue_date DATE NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'PAUSED', 'CLOSED')),
  current_token_number INTEGER NOT NULL DEFAULT 0 CHECK (current_token_number >= 0),
  next_token_number INTEGER NOT NULL DEFAULT 1 CHECK (next_token_number >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_queues_service_date UNIQUE (service_id, queue_date),
  CONSTRAINT chk_queues_token_order CHECK (next_token_number > current_token_number)
);

CREATE INDEX idx_queues_date_status ON queues (queue_date, status);

CREATE TRIGGER trg_queues_updated_at
  BEFORE UPDATE ON queues
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- F. tokens
CREATE TABLE tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  queue_id UUID NOT NULL REFERENCES queues(id) ON DELETE RESTRICT,
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE RESTRICT,
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE RESTRICT,
  citizen_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  token_number INTEGER NOT NULL CHECK (token_number > 0),
  status VARCHAR(20) NOT NULL DEFAULT 'BOOKED' CHECK (
    status IN ('BOOKED', 'ARRIVED', 'SERVING', 'COMPLETED', 'CANCELLED', 'NO_SHOW')
  ),
  booked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  estimated_start_at TIMESTAMPTZ,
  estimated_end_at TIMESTAMPTZ,
  arrived_at TIMESTAMPTZ,
  serving_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_tokens_queue_number UNIQUE (queue_id, token_number)
);

CREATE INDEX idx_tokens_citizen_status ON tokens (citizen_user_id, status);
CREATE INDEX idx_tokens_queue_status ON tokens (queue_id, status);
CREATE INDEX idx_tokens_facility_booked ON tokens (facility_id, booked_at);

CREATE TRIGGER trg_tokens_updated_at
  BEFORE UPDATE ON tokens
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- G. notifications
CREATE TABLE notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL,
  message TEXT NOT NULL,
  notification_type VARCHAR(50) NOT NULL,
  channel VARCHAR(30) NOT NULL DEFAULT 'IN_APP' CHECK (channel IN ('IN_APP', 'SMS', 'EMAIL')),
  delivery_status VARCHAR(30) NOT NULL DEFAULT 'PENDING' CHECK (
    delivery_status IN ('PENDING', 'SENT', 'FAILED')
  ),
  read_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_notifications_user_unread ON notifications (user_id, read_at, created_at DESC);

-- H. audit_logs
CREATE TABLE audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(60) NOT NULL,
  entity_id UUID,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_logs_entity ON audit_logs (entity_type, entity_id);
CREATE INDEX idx_audit_logs_actor_created ON audit_logs (actor_user_id, created_at DESC);
