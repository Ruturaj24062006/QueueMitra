-- Forward-only migration: token cancellation timestamp & active duplicate prevention

ALTER TABLE tokens
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS uq_tokens_active_citizen_queue
  ON tokens (queue_id, citizen_user_id)
  WHERE status IN ('BOOKED', 'ARRIVED', 'SERVING');
