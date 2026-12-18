# QueueMitra Database Architecture (Amazon RDS PostgreSQL 16)

## 1. Why Amazon RDS PostgreSQL Instead of DynamoDB

QueueMitra manages relational public-service entities with strong consistency requirements:

- **Facilities, Services, Officers, Queues, and Tokens** have clear foreign-key relationships and transactional state transitions (issuing sequential token numbers, updating queue positions, handling no-shows).
- **PostgreSQL 16** provides ACID transactions, row-level locking (`SELECT ... FOR UPDATE`), and SQL aggregations for officer/admin analytics.
- **Authentication separation**: Amazon Cognito handles passwords and authentication. PostgreSQL stores only `users.cognito_sub`—never user passwords.

## 2. Database Tables (`backend/migrations/001_initial_schema.sql`)

| Table | Purpose | Key Constraints |
| --- | --- | --- |
| `users` | Citizen, Officer, and Admin profiles | `PK(id)`, `UNIQUE(cognito_sub)`, `UNIQUE(email)`, `CHECK(role)` |
| `facilities` | Public service centers | `PK(id)`, `UNIQUE(name, city)`, `FK(created_by, approved_by -> users)`, `CHECK(category, approval_status, operating_status)` |
| `facility_operating_hours` | Weekly facility open/close schedule | `PK(id)`, `FK(facility_id)`, `UNIQUE(facility_id, day_of_week)`, `CHECK(opening_time < closing_time)` |
| `facility_officers` | Officer-to-facility assignments | `PK(id)`, `FK(facility_id, officer_user_id)`, partial `UNIQUE(facility_id, officer_user_id) WHERE status = 'ACTIVE'` |
| `services` | Services offered per facility | `PK(id)`, `FK(facility_id)`, `UNIQUE(facility_id, name)`, positive capacity/minutes checks |
| `queues` | Daily queue state per service | `PK(id)`, `FK(service_id)`, `UNIQUE(service_id, queue_date)`, `CHECK(next_token_number > current_token_number)` |
| `tokens` | Citizen digital queue tokens | `PK(id)`, `FK(queue_id, facility_id, service_id, citizen_user_id)`, `UNIQUE(queue_id, token_number)` |
| `notifications` | In-app, SMS, and email alerts | `PK(id)`, `FK(user_id)` |
| `audit_logs` | Immutable action audit trail (`JSONB`) | `PK(id)`, `FK(actor_user_id)` |

## 3. Migration & Seed Commands

Migrations are tracked in `schema_migrations` (`filename`, `checksum`, `applied_at`) and executed inside `BEGIN ... COMMIT` transactions (`ROLLBACK` on failure).

```bash
# Check migration status
npm run db:migrate:status

# Apply pending SQL migrations
npm run db:migrate

# Run idempotent demo seed script
npm run db:seed
```

## 4. Local PostgreSQL Configuration & Secrets Manager

- **AWS Lambda / Production**: Set `DATABASE_SECRET_ARN`. `backend/src/repositories/db.ts` fetches credentials from **AWS Secrets Manager** (`@aws-sdk/client-secrets-manager`) once per cold start and caches a `pg.Pool` (`max: 5`).
- **Local Development**: Leave `DATABASE_SECRET_ARN` empty in `backend/.env` and set `DATABASE_HOST`, `DATABASE_PORT`, `DATABASE_NAME`, `DATABASE_USER`, and `DATABASE_PASSWORD`.

## 5. Local PostgreSQL 16 Integration Testing (Docker Compose)

A development-only `docker-compose.yml` runs `postgres:16-alpine` on `127.0.0.1:5433` (`queuemitra_test` database, `tmpfs` storage) without touching AWS RDS:

```powershell
# Start isolated PostgreSQL 16 test container
npm run db:test:up

# Run real PostgreSQL 16 migration, constraint, and concurrency tests
$env:RUN_LIVE_PG_TESTS = "true"; npm run test:live-db

# Stop and remove test container
npm run db:test:down
```

## 6. Queue & Token Lifecycle and Concurrency

- **Business Date Timezone**: Queue dates are computed in `Asia/Kolkata` (`getBusinessDateIST()`) so daily queues do not drift across UTC midnight.
- **Queue State Transitions**: `OPEN` ↔ `PAUSED` → `CLOSED` (closed queues cannot be reopened/resumed).
- **Token State Transitions**: `BOOKED` → `ARRIVED` → `SERVING` → `COMPLETED` (or `NO_SHOW` from `BOOKED`/`ARRIVED`/`SERVING`).
- **Token Allocation & Cancellation (Migration `004`)**: `bookTokenInQueue()` locks the `queues` row with `SELECT ... FOR UPDATE`, verifies `OPEN` status, `APPROVED` facility, active service, and `next_token_number <= daily_capacity`, enforces one active token per citizen per queue (backed by partial unique index `uq_tokens_active_citizen_queue`), increments `next_token_number`, and inserts a `BOOKED` token. Cancelled tokens record `cancelled_at` and never decrement `next_token_number`, so numbers are never reused.

When token booking is implemented in later steps, `withTransaction` in `backend/src/repositories/db.ts` will execute:

1. `BEGIN` transaction.
2. Lock the target `queues` row with `SELECT ... FROM queues WHERE id = $1 FOR UPDATE`.
3. Verify `status = 'OPEN'` and check `next_token_number <= service.daily_capacity`.
4. Allocate `token_number = queue.next_token_number` and increment `queues.next_token_number`.
5. `INSERT INTO tokens (...)` (protected by `uq_tokens_queue_number`).
6. `COMMIT` (or `ROLLBACK` on any error).


## Migration `005_remaining_features_schema.sql`

- **`queues`**: Added `delay_minutes` (INTEGER, default `0`, check `0..240`).
- **`tokens`**:
  - Made `citizen_user_id` nullable to support officer-issued assisted walk-in tokens (`is_walk_in`, `walk_in_name`, `walk_in_phone`).
  - Added `queue_position`, `rejoin_count`, `rejoined_at`, `called_at`, `grace_minutes`, and `grace_expires_at` for late no-show rejoin and automated grace-timer tracking.
- **`facilities`**: Added `has_indoor_waiting` (BOOLEAN, default `false`) and dropped the static `facilities_category_check` constraint in favor of dynamic categories.
- **`service_categories`**: Added dynamic category management table (`id`, `code`, `display_name`, `description`, `icon_name`, `is_active`, `created_at`, `updated_at`), pre-seeded with `RATION_SHOP`, `HOSPITAL`, `GOVERNMENT_OFFICE`, `RTO`, `SERVICE_CENTER`, and `OTHER`.
