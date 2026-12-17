-- Forward-only migration: facility weekly operating hours

CREATE TABLE facility_operating_hours (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  day_of_week VARCHAR(10) NOT NULL CHECK (
    day_of_week IN ('MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY')
  ),
  opening_time TIME,
  closing_time TIME,
  is_closed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_facility_operating_hours_day UNIQUE (facility_id, day_of_week),
  CONSTRAINT chk_operating_hours_valid CHECK (
    (is_closed = TRUE AND opening_time IS NULL AND closing_time IS NULL)
    OR
    (is_closed = FALSE AND opening_time IS NOT NULL AND closing_time IS NOT NULL AND opening_time < closing_time)
  )
);

CREATE INDEX idx_facility_operating_hours_facility
  ON facility_operating_hours (facility_id);

CREATE TRIGGER trg_facility_operating_hours_updated_at
  BEFORE UPDATE ON facility_operating_hours
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();
