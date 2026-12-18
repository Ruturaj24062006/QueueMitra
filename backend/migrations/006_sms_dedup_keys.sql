-- Forward-only migration: durable SMS deduplication log for at-most-once optional SNS SMS dispatch

CREATE TABLE IF NOT EXISTS sms_dispatch_log (
  dedupe_key VARCHAR(200) PRIMARY KEY,
  notification_type VARCHAR(60) NOT NULL,
  status VARCHAR(20) NOT NULL CHECK (status IN ('PENDING', 'SENT', 'FAILED')),
  message_id VARCHAR(128),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
