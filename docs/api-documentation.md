# QueueMitra API Documentation

## Response Envelope

All endpoints return a consistent JSON envelope:

```json
{
  "success": true,
  "message": "Request completed successfully",
  "data": {},
  "timestamp": "2026-12-17T00:00:00.000Z"
}
```

Errors return:

```json
{
  "success": false,
  "message": "Error description",
  "error": { "code": "ERROR_CODE" },
  "timestamp": "2026-12-17T00:00:00.000Z"
}
```

## Health Endpoint

- **`GET /health`** (Public) — Returns `{ "service": "QueueMitra API", "status": "healthy" }`.

## Authentication & Account Endpoints (`/api/account/*`)

- **`POST /api/account/register`** (Public)
  - Registers a `CITIZEN` (active immediately after email verification, added to Cognito `CITIZEN` group) or an `OFFICER` registration request (`isActive: false`, no `OFFICER` group until approved by an `ADMIN`).
  - `ADMIN` cannot be self-registered.
- **`POST /api/account/confirm`** (Public)
  - Confirms email verification code via Cognito `ConfirmSignUp`.
- **`POST /api/account/login`** (Public)
  - Authenticates via Cognito `USER_PASSWORD_AUTH` and returns `{ accessToken, idToken, refreshToken, expiresIn, tokenType }`.
- **`POST /api/account/logout`** (Bearer Access Token)
  - Revokes Cognito session via `GlobalSignOut`.
- **`GET /api/account/me`** (Authenticated — Cognito JWT Authorizer)
  - Returns `{ id, cognitoSub, fullName, email, phone, role, isActive }`. Disabled/pending users are rejected with `403`.
- **`PATCH /api/account/me`** (Authenticated — Cognito JWT Authorizer)
  - Updates permitted profile fields (`fullName`, `phone`) only. Strict Zod validation rejects attempts to pass `role` or `isActive`.

## Officer Facility Endpoints (`/api/officer/facilities*`) — `OFFICER` Role Required

- **`POST /api/officer/facilities`** — Registers a new facility (`PENDING` approval status, `created_by` set from authenticated JWT/DB user). Rejects attempts to spoof `approvalStatus`.
- **`GET /api/officer/facilities`** — Lists facilities created by the officer and `APPROVED` facilities assigned via `facility_officers`.
- **`GET /api/officer/facilities/{id}`** — Returns facility details only if the officer created it or holds an active assignment (`403` otherwise).

- **`POST /api/officer/facilities/{facilityId}/services`** — Creates an active service for an `APPROVED` facility.
- **`GET /api/officer/facilities/{facilityId}/services`** — Lists all services for an authorized facility.
- **`PATCH /api/officer/services/{serviceId}`** — Updates permitted service fields (`name`, `description`, `averageServiceMinutes`, `dailyCapacity`, `isActive`).
- **`DELETE /api/officer/services/{serviceId}`** — Soft-deactivates a service (`is_active = false`).
- **`PUT /api/officer/facilities/{facilityId}/operating-hours`** — Transactionally saves the 7-day (`MONDAY`–`SUNDAY`) schedule.
- **`GET /api/officer/facilities/{facilityId}/operating-hours`** — Fetches weekly operating hours.

## Notification Endpoints (`/api/notifications*`) — Authenticated (All Roles)

- **`GET /api/notifications?page=1&limit=20`** — Returns paginated in-app notifications and `unreadCount` for the authenticated user.
- **`GET /api/notifications/unread-count`** — Returns `{ unreadCount }` for the authenticated user.
- **`PATCH /api/notifications/{notificationId}/read`** — Marks a single owned notification as read (`403` if owned by another user).
- **`PATCH /api/notifications/read-all`** — Marks all unread notifications as read for the authenticated user.

## Citizen Token Booking Endpoints (`/api/citizen/*`) — `CITIZEN` Role Required

- **`POST /api/citizen/queues/{queueId}/tokens`** — Atomically books a `BOOKED` token using `SELECT ... FOR UPDATE` on the queue row, verifying `OPEN` status, `APPROVED` facility, active service, daily capacity, and no duplicate active token (`409` on duplicate or full/paused/closed).
- **`GET /api/citizen/tokens`** — Lists the authenticated citizen's tokens with facility, service, and queue status details.
- **`GET /api/citizen/tokens/{tokenId}`** — Returns token details if owned by the authenticated citizen (`403` otherwise).
- **`POST /api/citizen/tokens/{tokenId}/cancel`** — Cancels a `BOOKED` token owned by the citizen (`cancelled_at` recorded; token number is never reused).
- **`GET /api/citizen/tokens/{tokenId}/eta`** — Returns dynamic ETA (`tokensAhead`, `estimatedWaitRangeMinutes`, `estimatedArrivalRange` in `Asia/Kolkata`, `isProvisional`, and `reason`).
- **`GET /api/citizen/tokens/{tokenId}/arrival-recommendation`** — Combines dynamic queue ETA with Open-Meteo facility weather and winter arrival advisories (falls back to queue ETA if weather is unavailable).

## Officer Queue Management Endpoints (`/api/officer/services/*`, `/api/officer/queues/*`) — `OFFICER` Role Required

- **`POST /api/officer/services/{serviceId}/queue/open`** — Opens today's queue (`Asia/Kolkata` business date) for an active service at an approved facility (idempotent if already `OPEN`).
- **`GET /api/officer/services/{serviceId}/queue/today`** — Returns today's queue and dashboard summary (`totalTokens`, `completedTokens`, `waitingTokens`, `currentlyServingToken`, `noShowCount`, `cancelledCount`, `currentTokenNumber`, `nextEligibleToken`).
- **`POST /api/officer/queues/{queueId}/pause`** / **`resume`** / **`close`** — Manages queue state transitions (`CLOSED` queues cannot be resumed).
- **`POST /api/officer/queues/{queueId}/call-next`** — Atomically locks the queue and selects the next eligible (`ARRIVED` or `BOOKED`) token in `token_number` order, enforcing at most one `SERVING` token per queue.
- **`GET /api/officer/queues/{queueId}/tokens`** — Lists all tokens in the queue ordered by `token_number`.
- **`POST /api/officer/queues/{queueId}/tokens/{tokenId}/arrive`** / **`start`** / **`complete`** / **`no-show`** — Executes validated token state transitions with timestamps and `audit_logs`.
- **`GET /api/officer/queues/{queueId}/eta`** — Returns queue-level ETA metrics (`averageServiceMinutes`, `waitingCount`, next-token wait range).
- **`GET /api/officer/queues/{queueId}/arrival-overview`** — Returns queue ETA overview alongside facility weather conditions and advisories.

## Public Facility Discovery Endpoints (`/api/public/facilities*`) — Unauthenticated

- **`GET /api/public/facilities?search=&category=&city=&page=1&limit=12`** — Lists `APPROVED` facilities with search, category filter, and pagination.
- **`GET /api/public/facilities/alternatives?serviceId=&latitude=&longitude=&city=&radiusKm=25&limit=5`** — Recommends open, approved alternative facilities offering the same active service with available token capacity, ranked by approximate Haversine distance (when coordinates are supplied) and estimated queue wait. Never saves or logs citizen coordinates or auto-transfers tokens.
- **`GET /api/public/facilities/{facilityId}`** — Returns public details for an `APPROVED` facility.
- **`GET /api/public/facilities/{facilityId}/services`** — Lists active services for an `APPROVED` facility.
- **`GET /api/public/facilities/{facilityId}/operating-hours`** — Lists weekly operating hours for an `APPROVED` facility.
- **`GET /api/public/services/{serviceId}/queue/today`** — Returns today's queue status, `bookingAvailable` flag, `waitingTokensCount`, `currentTokenNumber`, and `dailyCapacity` without exposing private user data.
- **`GET /api/public/weather?lat=&lon=`** — Served by the dedicated non-VPC `WeatherFunction` Lambda to fetch and cache (10 min) Open-Meteo weather data over HTTPS.
- **`POST /api/public/weather/arrival`** — Served by the non-VPC `WeatherFunction` Lambda; accepts `{ eta, latitude, longitude }`, fetches Open-Meteo weather server-side, and returns the combined `ArrivalRecommendationResult` without exposing RDS Lambdas to external internet calls.

## Admin Facility Approval & Platform Oversight Endpoints (`/api/admin/*`) — `ADMIN` Role Required

- **`GET /api/admin/dashboard`** — Returns real-time counts for facilities, officers, today's queues, today's tokens, and 7-day daily token activity.
- **`GET /api/admin/officers?status=PENDING|ACTIVE`** — Lists officer accounts and assigned facility counts.
- **`POST /api/admin/officers/{officerId}/approve`** — Transactionally activates a pending officer, assigns Cognito `OFFICER` group (rolling back if Cognito fails), logs `OFFICER_APPROVED`, and notifies the officer.
- **`POST /api/admin/officers/{officerId}/reject`** — Rejects an officer registration with a required reason, logs `OFFICER_REJECTED`, and notifies the officer.
- **`PATCH /api/admin/officers/{officerId}/status`** — Activates or deactivates an officer and syncs the Cognito `OFFICER` group.
- **`GET /api/admin/queues`** — Read-only platform-wide queue monitoring for today.
- **`GET /api/admin/audit-logs?action=&actorUserId=&fromDate=&toDate=&page=1&limit=20`** — Paginated, immutable audit log viewer.

## Admin Facility Approval Endpoints (`/api/admin/facilities*`) — `ADMIN` Role Required

- **`GET /api/admin/facilities?status=PENDING|APPROVED|REJECTED`** — Lists facilities for review.
- **`GET /api/admin/facilities/{id}`** — Returns full facility details.
- **`POST /api/admin/facilities/{id}/approve`** — Transactionally approves a facility, records `approved_by` and `approved_at`, and logs `FACILITY_APPROVED` in `audit_logs` (blocks self-approval).
- **`POST /api/admin/facilities/{id}/reject`** — Transactionally rejects a facility with a required `reason` (`rejection_reason`), records `rejected_by`/`rejected_at`, and logs `FACILITY_REJECTED` in `audit_logs`.


## Additional Application Endpoints (Phases 1–8)

### Officer Queue Delay & Walk-In
- **`POST /api/officer/queues/{queueId}/delay`** — Sets queue delay (`delayMinutes`: `0–240`), updates ETA calculations, notifies waiting citizens in-app, and writes `QUEUE_DELAY_UPDATED` to `audit_logs`.
- **`POST /api/officer/queues/{queueId}/walk-in`** — Issues an assisted walk-in token (`citizenName` and `phone` optional) inside a locked PostgreSQL transaction respecting daily capacity.

### Citizen Late Rejoin
- **`POST /api/citizen/tokens/{tokenId}/rejoin`** — Allows a citizen's `NO_SHOW` token (single rejoin limit) to rejoin behind up to 2 waiting tokens when the queue is `OPEN` and under capacity.

### Winter Travel Intelligence & Public Categories
- **`POST /api/public/arrival`** — Evaluates winter arrival recommendation (Open-Meteo weather + `hasIndoorWaiting` advisory + optional 25% fog travel-time buffer via `travelTimeService`).
- **`GET /api/public/categories`** — Lists active dynamic service categories from `service_categories`.

### Admin Category Management
- **`GET /api/admin/categories`** — Lists all service categories (active and inactive).
- **`POST /api/admin/categories`** — Creates a new service category (`code`, `displayName`, optional `description`, `iconName`).
- **`PATCH /api/admin/categories/{code}`** — Updates a category's display details or active status.
- **`DELETE /api/admin/categories/{code}`** — Soft-deactivates a category (`is_active = false`).

### Account Password Recovery
- **`POST /api/account/forgot-password`** — Initiates Cognito `ForgotPasswordCommand` for a registered email.
- **`POST /api/account/reset-password`** — Confirms password reset via Cognito `ConfirmForgotPasswordCommand` (`email`, `code`, `newPassword`).
