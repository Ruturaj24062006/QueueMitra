# QueueMitra Development Deployment Runbook (`ap-south-1`)

> **Important**: This runbook is for a **controlled development deployment** (`env=dev`). Commands marked **`[COSTS MONEY]`** create billable AWS resources, and commands marked **`[DESTRUCTIVE]`** delete resources or data. Never commit real passwords, tokens, or `.env` files to Git.

---

## 1. Prerequisites

- **Tools**: Node.js 22+, npm, AWS CLI v2, Git.
- **Local Verification Already Passing**:
  - `npm run typecheck`
  - `npm run build:backend` & `npm run build:frontend`
  - `npm run test:unit` (105 tests) & `npm run test:integration` (3 tests)
  - `npm run cdk:synth` (`esbuild` in `infrastructure/` bundles all 8 Node.js 22 Lambdas + `backend/certs/rds-global-bundle.pem`)
- **IAM Permissions**: Deployment IAM user/role in `ap-south-1` with permissions for CloudFormation, VPC/EC2, RDS, Secrets Manager, Cognito, Lambda, API Gateway v2, EventBridge, SNS, CloudWatch Logs, and S3 (CDK assets).

---

## 2. AWS Account Checks

Run these read-only checks before deploying:

```powershell
# 1. Verify AWS CLI & active identity
aws --version
aws sts get-caller-identity

# 2. Verify default region is ap-south-1
aws configure get region
```

Confirm:
- `Account` matches your intended AWS account ID.
- Region is `ap-south-1` (Mumbai).
- Check **AWS Billing & Cost Management → Credits** to confirm your ~$100 credits are active.

---

## 3. Cost-Control Setup

1. **Create an AWS Budget Alert** (Billing & Cost Management → Budgets → Create budget → Monthly Cost Budget):
   - Set a low threshold (e.g., `$15` / `$25` for a 15–30 day dev window with alerts at 50%, 80%, and 100% of actual + forecasted spend) with email notifications.
2. **Services That Charge Even When RDS Is Stopped**:
   - **Secrets Manager Interface VPC Endpoint (2 AZs)**: Charges hourly per AZ while deployed, **even when RDS is stopped**.
   - **Secrets Manager Secrets** (`QueueMitraDbSecret`, `InternalSyncSecret`): Charge per-secret monthly while deployed.
   - **RDS Storage & Backups** (`20 GB` gp3 + automated snapshots): Continue charging while RDS is stopped.
   - **RDS `db.t4g.micro` Compute**: Paused when stopped, **but AWS automatically restarts a stopped RDS instance after 7 days**.
3. **Cost-Saving Defaults Already Configured**:
   - `natGateways: 0` (zero NAT Gateways).
   - `monitoringInterval: 0` (no Enhanced RDS Monitoring).
   - CloudWatch Logs retention: `7` days in `dev`.
   - Verify exact `ap-south-1` rates in the AWS Pricing Calculator before leaving resources deployed.

---

## 4. CDK Bootstrap

One-time per AWS account + `ap-south-1` region (`[COSTS MONEY]` creates minimal S3 bootstrap bucket/roles):

```powershell
npx --prefix infrastructure cdk bootstrap aws://<ACCOUNT_ID>/ap-south-1
```

---

## 5. Pre-Deployment Review

```powershell
# Synthesize CloudFormation template (dev by default)
npm run cdk:synth

# Preview resource additions before deploying
npm run cdk:diff
```

Verify in `infrastructure/cdk.out/QueueMitraStack.template.json`:
- `natGateways: 0` (zero NAT Gateways).
- RDS `PubliclyAccessible: false`, `StorageEncrypted: true`, `DBInstanceClass: db.t4g.micro`.
- `SecretsManagerVpcEndpoint` attached to private subnets + `lambdaSecurityGroup`.
- `ALLOW_REFRESH_TOKEN_AUTH` enabled on `QueueMitraWebClient`.
- Stage/route throttling configured on `QueueMitraHttpApi`.

---

## 6. Development Stack Deployment Commands

> **`[COSTS MONEY]`**: Provisions VPC, RDS PostgreSQL 16, Secrets Manager secrets & VPC endpoint, Cognito, 8 Lambdas, API Gateway, EventBridge, SNS, and CloudWatch Log Groups.

```powershell
npm run cdk:deploy
```

Record the CloudFormation Outputs printed at completion:
- `ApiBaseUrl`
- `CognitoUserPoolId`
- `CognitoUserPoolClientId`
- `RdsEndpointAddress`
- `DatabaseSecretArn`
- `SnsTopicArn`

*(Note: For `env=prod`, `npm --prefix infrastructure run synth -- -c env=prod -c allowedOrigins=https://<your-domain>` is mandatory.)*

---

## 7. Database Migration Procedure (In-VPC)

RDS is in `PRIVATE_ISOLATED` subnets (`publiclyAccessible: false`), so `npm run db:migrate` cannot connect from your laptop.

### Why CodeBuild in `PRIVATE_ISOLATED` Is NOT Recommended Here
With `natGateways: 0`, a CodeBuild project inside `PRIVATE_ISOLATED` subnets **cannot** reach GitHub, `registry.npmjs.org` (`npm ci`), or CloudWatch Logs without adding extra paid VPC endpoints (`s3`, `logs`, `codebuild`, etc.). Additionally, the repository does not use npm workspaces (`npm ci --workspace=backend` is invalid).

### Recommended Method: One-Time Migration Lambda (Zero Extra VPC Endpoints)
The simplest, cheapest, zero-NAT method compatible with the existing VPC is a **one-time in-VPC Migration Lambda** (`NodejsFunction` attached to `databaseLambdaVpcConfig` with `DATABASE_SECRET_ARN` and `DATABASE_SSL_CA_PATH=/var/task/certs/rds-global-bundle.pem`):
- **Why it works with 0 NAT & 0 new VPC endpoints**:
  - `esbuild` bundles `pg`, `backend/src/db/migrator.ts`, `backend/migrations/*.sql`, and `backend/certs/rds-global-bundle.pem` at `cdk deploy` time (no `npm ci` inside VPC).
  - Lambda writes CloudWatch Logs automatically without a `logs` VPC endpoint.
  - Reads `DATABASE_SECRET_ARN` via the existing `SecretsManagerVpcEndpoint`.
  - Connects to RDS on `5432` via `lambdaSecurityGroup`.
- **Execution & Safety**:
  - `runMigrations()` in `backend/src/db/migrator.ts` executes each `*.sql` file inside `BEGIN ... COMMIT` (rolling back cleanly on error) and records checksums in `schema_migrations` so migrations never run twice.
  - Invoke once via `aws lambda invoke --function-name <MigrationFunctionName> out.json`, verify `appliedNow` in `out.json`, and remove/disable the migration function afterward.
  - **Never** run `backend/scripts/seed.ts` in production (it now throws if `NODE_ENV=production`).
- *(Alternative if you want to run `npm run db:migrate` directly via CLI without modifying CDK: launch a temporary SSM-managed EC2 micro instance in a **Public** subnet with temporary outbound HTTPS and `lambdaSecurityGroup`? Better to keep RDS accessible only from `lambdaSecurityGroup` and use the Migration Lambda.)*

---

## 8. Initial Admin Provisioning

Public `/api/account/register` only creates `CITIZEN` or inactive `OFFICER` accounts. Provision the first `ADMIN` manually:

1. **Create Admin in Cognito** (never commit real passwords):
   ```powershell
   aws cognito-idp admin-create-user `
     --region ap-south-1 `
     --user-pool-id <CognitoUserPoolId> `
     --username <ADMIN_EMAIL> `
     --message-action SUPPRESS `
     --user-attributes Name=email,Value=<ADMIN_EMAIL> Name=email_verified,Value=true Name=name,Value="<ADMIN_FULL_NAME>"

   aws cognito-idp admin-set-user-password `
     --region ap-south-1 `
     --user-pool-id <CognitoUserPoolId> `
     --username <ADMIN_EMAIL> `
     --password "<STRONG_PASSWORD>" `
     --permanent

   aws cognito-idp admin-add-user-to-group `
     --region ap-south-1 `
     --user-pool-id <CognitoUserPoolId> `
     --username <ADMIN_EMAIL> `
     --group-name ADMIN
   ```
2. **Fetch the Cognito `sub`**:
   ```powershell
   aws cognito-idp admin-get-user `
     --region ap-south-1 `
     --user-pool-id <CognitoUserPoolId> `
     --username <ADMIN_EMAIL> `
     --query "UserAttributes[?Name=='sub'].Value | [0]" --output text
   ```
3. **Insert matching PostgreSQL `users` row** (via the in-VPC Migration/Bootstrap Lambda or in-VPC SQL session using `DATABASE_SECRET_ARN`):
   ```sql
   INSERT INTO users (cognito_sub, full_name, email, role, is_active)
   VALUES ('<COGNITO_SUB>', '<ADMIN_FULL_NAME>', '<ADMIN_EMAIL>', 'ADMIN', TRUE)
   ON CONFLICT (cognito_sub) DO UPDATE
   SET role = 'ADMIN', is_active = TRUE;
   ```
4. **Verify**: Log in via `POST <ApiBaseUrl>/api/account/login` and verify `GET <ApiBaseUrl>/api/admin/dashboard` returns `200 OK`.

---

## 9. Frontend Deployment (AWS Amplify Hosting)

- **Recommendation**: **AWS Amplify Hosting** (built-in HTTPS, GitHub CI/CD, SPA routing).
- **Cognito Callback URLs**: Not required—QueueMitra uses `USER_PASSWORD_AUTH` / `USER_SRP_AUTH` directly via `/api/account/login`, not Cognito Hosted UI OAuth redirects.
- **CORS Note**: In `infrastructure/lib/queuemitra-stack.ts`, `env=dev` defaults `corsOrigins` to `['http://localhost:5173']`. To test an Amplify-hosted frontend (`https://<branch>.<app-id>.amplifyapp.com`), either run the frontend locally on `http://localhost:5173` against `ApiBaseUrl`, or pass your Amplify HTTPS origin via `allowedOrigins` (using `-c env=prod -c allowedOrigins=https://...` or updating dev `allowedOrigins` in CDK before deploying).
- **Environment Variables** (`frontend/.env` or Amplify Environment Variables):
  - `VITE_API_BASE_URL=<ApiBaseUrl>`
  - `VITE_AWS_REGION=ap-south-1`
  - `VITE_COGNITO_USER_POOL_ID=<CognitoUserPoolId>`
  - `VITE_COGNITO_CLIENT_ID=<CognitoUserPoolClientId>`
- **Build & SPA Rewrite**:
  - Build command: `npm --prefix frontend run build` (artifact directory: `frontend/dist`).
  - Amplify SPA rewrite rule: `</^[^.]+$|\.(?!(css|gif|ico|jpg|js|png|txt|svg|woff|woff2|ttf|map|json)$)([^.]+$)/>` → `/index.html` (`200`).

---

## 10. End-to-End Smoke Testing (Post-Deploy)

1. `GET <ApiBaseUrl>/health` → `200 OK`.
2. `GET <ApiBaseUrl>/api/public/facilities` → `200 OK`.
3. `GET <ApiBaseUrl>/api/public/weather?lat=31.1048&lon=77.1734` → `200 OK` (verifies live Open-Meteo HTTPS from `WeatherFunction`).
4. Register & confirm Citizen → Login → Verify `/account` and `/citizen/tokens`.
5. Register Officer → Login as Admin → Approve Officer on `/admin` (verifies `AdminFunction` → `InternalSyncSecret` → `CognitoAdminFunction` → Cognito `OFFICER` group).
6. Officer creates & Admin approves facility → Officer creates service & opens queue → Citizen books & cancels token → Logout.

---

## 11. Troubleshooting

- **Lambda DB timeout / TLS error**: Confirm `DATABASE_SSL_CA_PATH=/var/task/certs/rds-global-bundle.pem`, `SecretsManagerVpcEndpoint` is healthy, and `lambdaSecurityGroup` is allowed on RDS port `5432`.
- **CORS blocked in browser**: Confirm frontend origin exactly matches `QueueMitraHttpApi` `corsPreflight.allowOrigins` (no trailing slash).
- **`403` on `/api/admin/cognito/officers/sync-group`**: Ensure `InternalSyncSecret` is readable by both `AdminFunction` and `CognitoAdminFunction` and `syncTicket` is used within 60 seconds.

---

## 12. Rollback & Cleanup

- **Application / Infrastructure Rollback**:
  - Revert the Git commit and run `npm run cdk:deploy` (or let CloudFormation roll back a failed stack update).
- **Database Rollback Policy**:
  - **Never blindly revert or `DROP` database schema changes** after live data exists.
  - If a migration file fails partway, `migrator.ts` rolls back that single file's transaction (`BEGIN ... ROLLBACK`) automatically without partial schema corruption.
  - If an already-applied migration causes an issue, write a **new forward-only corrective migration** (`005_*.sql`) or restore RDS from an automated snapshot.
- **Pause Costs Between Hackathon Sessions (`[COSTS MONEY]` endpoints remain)**:
  - Stop RDS `queuemitra-dev-db` in AWS Console (note: RDS auto-restarts after 7 days; `SecretsManagerVpcEndpoint` and secrets continue billing).
- **Full Teardown (`[DESTRUCTIVE]`)**:
  - Delete Amplify app (if created) and any temporary migration resource.
  - Destroy the dev stack:
    ```powershell
    npx --prefix infrastructure cdk destroy
    ```
  - Verify in AWS Console → CloudFormation, RDS, VPC, and Secrets Manager that all resources are deleted.

---

## 13. Final Verification Checklist

- [ ] AWS CLI identity & `ap-south-1` region confirmed
- [ ] AWS Budgets alert created
- [ ] `npm run cdk:synth` & `npm run cdk:diff` reviewed
- [ ] `npm run cdk:deploy` completed & outputs recorded
- [ ] In-VPC RDS migrations (`001`–`004`) applied & temporary runner cleaned up
- [ ] Initial Admin provisioned in Cognito + PostgreSQL
- [ ] Frontend deployed/configured with `VITE_API_BASE_URL` & matching CORS origin
- [ ] Live smoke tests passed
