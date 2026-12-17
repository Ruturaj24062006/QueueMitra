# QueueMitra Architecture

## 1. AWS Infrastructure Architecture (`ap-south-1`)

QueueMitra is deployed in **ap-south-1 (Mumbai)** using **AWS CDK (TypeScript)**:

- **Amazon Cognito**: User Pool, Web App Client, and RBAC groups (`ADMIN`, `OFFICER`, `CITIZEN`).
- **Amazon API Gateway HTTP API**: Public `GET /health` and `/api/public/*` routes, stage-level and route-level throttling, and a Cognito JWT authorizer for `/api/account/*`, `/api/citizen/*`, `/api/officer/*`, and `/api/admin/*`.
- **AWS Lambda (Node.js 22)**: 8 `NodejsFunction` (`esbuild`-bundled) handlers (`HealthCheck`, `Account`, `Officer`, `Citizen`, `Admin`, `Public` inside `PRIVATE_ISOLATED` subnets; `Weather` and `CognitoAdmin` outside the VPC) with least-privilege IAM roles and CloudWatch Log Groups.
- **Amazon VPC**: 2 Availability Zones with Public and Private Isolated subnets (`natGateways: 0`) plus a **Secrets Manager Interface VPC Endpoint** so isolated DB Lambdas retrieve secrets without NAT Gateways.
- **Amazon RDS PostgreSQL 16**: Placed in Private Isolated subnets (`publiclyAccessible: false`), encrypted at rest, TLS-verified via packaged `rds-global-bundle.pem` (`rejectUnauthorized: true`), and reachable on port `5432` **only** from the backend Lambda security group.
- **AWS Secrets Manager**: Auto-generates and stores RDS credentials plus `InternalSyncSecret` (HMAC-SHA256 key binding `AdminFunction` -> `CognitoAdminFunction` officer group sync tickets).
- **Amazon EventBridge & Amazon SNS**: EventBus and Notification Topic foundations for scheduled jobs and optional alerts.
- **Amazon CloudWatch**: Lambda logs, API Gateway access logs, and RDS PostgreSQL logs/metrics.

## 2. Networking Options for External Weather API Calls

Because the MVP VPC uses `natGateways: 0` to save ~$32/month in idle NAT Gateway charges:

1. **Option A (Recommended for MVP)**: Keep external weather-fetching Lambdas **outside the VPC** (they have direct internet access at $0 extra networking cost) and pass weather data into EventBridge/RDS via a non-VPC or decoupled step, **or**
2. **Option B**: Add a **Secrets Manager Interface VPC Endpoint** (~$7.20/month per AZ) if VPC-attached Lambdas need Secrets Manager without NAT, or a **NAT Gateway** (~$32/month + data processing) if VPC-attached Lambdas must call external HTTPS APIs directly.

## 3. Authentication & Role-Based Access Control

- **Amazon Cognito**: Handles sign-up, email verification, password policy, login (`USER_PASSWORD_AUTH`), and session revocation (`GlobalSignOut`).
- **JWT Validation**: Protected API Gateway routes validate Cognito JWTs and pass trusted claims (`sub`, `cognito:groups`) to Lambda.
- **PostgreSQL Profile Sync**: `users.cognito_sub` links the Cognito identity to the relational profile (`full_name`, `email`, `phone`, `role`, `is_active`). No passwords are stored in PostgreSQL.
- **RBAC & Approval**: Citizens receive `CITIZEN` immediately. Officer registrations create a pending record (`is_active = false`) without Cognito `OFFICER` permissions until an `ADMIN` approves them. `requireActiveUser()` rejects unauthenticated (`401`), disabled/pending (`403`), or unauthorized role (`403`) requests.

- **Facility Registration & Approval Workflow**:
  1. Authenticated `OFFICER` users submit facility registrations via `POST /api/officer/facilities`, always initialized to `approval_status = 'PENDING'`.
  2. Authenticated `ADMIN` users review pending facilities and approve (`POST /api/admin/facilities/{id}/approve`) or reject with a reason (`POST /api/admin/facilities/{id}/reject`) inside PostgreSQL transactions with `audit_logs` entries.
  3. Officer access to approved facilities is governed by ownership (`created_by`) or active `facility_officers` assignments.

- **Dynamic Queue ETA Engine (`backend/src/algorithms/eta.ts`)**:
  - Formula: `estimated_wait = current_service_remaining + (tokens_ahead × average_service_duration)` using `Asia/Kolkata` timestamps.
  - Historical average uses `completed_at - serving_at` across `COMPLETED` tokens when `sampleCount >= 3`, falling back to `services.average_service_minutes` (marked `isProvisional: true`) otherwise.
  - Uncertainty range applies a ±20% margin (minimum ±2 minutes when wait > 0).
  - `PAUSED` and `CLOSED` queues return `estimatedWaitMinutes: null` with a clear explanation; `CANCELLED`, `COMPLETED`, and `NO_SHOW` tokens are excluded from `tokensAhead`.

- **Winter-Aware Arrival Intelligence (`backend/src/weather/`, `backend/src/algorithms/arrival.ts`)**:
  - **Weather Provider**: Open-Meteo (`https://api.open-meteo.com/v1/forecast`, `Asia/Kolkata` timezone) behind `WeatherProvider` interface with 10-minute in-memory caching per coordinate pair.
  - **Networking**: Dedicated `WeatherFunction` Lambda runs **outside** the isolated database VPC so it can reach Open-Meteo over HTTPS with `natGateways: 0`, while DB-connected Lambdas remain in `PRIVATE_ISOLATED` subnets and never call Open-Meteo. Citizen and officer UIs fetch trusted `queueEta` + `facilityCoordinates` from RDS Lambdas and enrich via `POST /api/public/weather/arrival` on `WeatherFunction`.
  - **Arrival Logic**: Preserves the original queue ETA and applies product-level winter thresholds (`lowApparentTempC: 10`, `veryLowApparentTempC: 5`, `poorVisibilityMeters: 1000`, `rainPrecipitationMm: 0.5`, `strongWindKmh: 30`) to generate advisories and a modest arrival window adjustment when travel-impacting weather is detected. Falls back cleanly to standard queue ETA when coordinates or weather data are unavailable.

- **In-App Notifications (`backend/src/repositories/notificationRepo.ts`)**:
  - Reuses the PostgreSQL `notifications` table (`channel = 'IN_APP'`, `delivery_status = 'SENT'`, `read_at`).
  - Notifications are inserted inside the same `withTransaction()` client as token booking, cancellation, queue pause/close, call-next, arrival, start, completion, and no-show operations—guaranteeing atomicity without nested transactions.

- **Smart Alternative Facility Discovery (`backend/src/algorithms/alternatives.ts`)**:
  - Filters strictly for `APPROVED`, `OPEN` facilities with active matching services, `OPEN` queues, and remaining `daily_capacity`.
  - Uses Haversine straight-line distance (`calculateHaversineDistanceKm`) only for the current request when optional browser geolocation is granted (never saved or logged), falling back to manual city search otherwise.
  - Ranks by `waitMinutes + distanceKm * 3` (or `waitMinutes` without coordinates) and requires explicit citizen selection before booking via the standard transactional flow.

## 4. Backend Request–Response Flow

1. **API Gateway** receives the HTTP request and validates the **Cognito JWT** on protected routes.
2. **Lambda Handler (`handlers/`)** invokes **Middleware (`middleware/auth.ts`)** to extract `AuthenticatedUser` and enforce role permissions.
3. **Validators (`validators/`)** validate inputs with **Zod**.
4. **Repositories (`repositories/db.ts`)** obtain a cached `pg` connection pool (`getPool()` / `withTransaction()`), loading credentials from **AWS Secrets Manager** via the **Secrets Manager Interface VPC Endpoint** in AWS (or local env vars in development), and query **Amazon RDS PostgreSQL**.
5. **Response & Error Utilities (`utils/response.ts`, `utils/errors.ts`)** return a consistent JSON envelope (`success`, `message`, `data` or `error`, `timestamp`).
