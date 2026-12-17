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

## Admin Facility Approval Endpoints (`/api/admin/facilities*`) — `ADMIN` Role Required

- **`GET /api/admin/facilities?status=PENDING|APPROVED|REJECTED`** — Lists facilities for review.
- **`GET /api/admin/facilities/{id}`** — Returns full facility details.
- **`POST /api/admin/facilities/{id}/approve`** — Transactionally approves a facility, records `approved_by` and `approved_at`, and logs `FACILITY_APPROVED` in `audit_logs` (blocks self-approval).
- **`POST /api/admin/facilities/{id}/reject`** — Transactionally rejects a facility with a required `reason` (`rejection_reason`), records `rejected_by`/`rejected_at`, and logs `FACILITY_REJECTED` in `audit_logs`.
