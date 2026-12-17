# QueueMitra AWS Deployment Guide (`ap-south-1`)

## 1. Prerequisites

1. **AWS Account & IAM Permissions**: Configure AWS CLI (`aws configure`) in `ap-south-1` with permissions for CloudFormation, VPC, RDS, Secrets Manager, Cognito, Lambda, API Gateway, EventBridge, SNS, and CloudWatch.
2. **AWS CDK Bootstrap** (one-time per account/region):
   ```bash
   npx cdk bootstrap aws://<ACCOUNT_ID>/ap-south-1
   ```
3. **Dependencies Installed**: Ensure root, `backend/`, `frontend/`, and `infrastructure/` dependencies are installed (`esbuild` in `infrastructure` bundles all 8 Node.js 22 Lambda functions and copies `backend/certs/rds-global-bundle.pem` into database Lambda assets automatically).

## 2. Synthesize & Deploy Commands

```bash
# Typecheck all workspaces & synthesize dev template
npm run typecheck
npm run cdk:synth

# Preview dev changes before deploying
npm run cdk:diff

# Deploy dev stack
npm run cdk:deploy

# Synthesize production configuration (MUST supply real HTTPS allowedOrigins)
npm --prefix infrastructure run synth -- -c env=prod -c allowedOrigins=https://<your-frontend-domain>
```

> **Note**: Production synthesis intentionally fails if `allowedOrigins` is missing, non-HTTPS, `localhost`, or a placeholder domain (`example.com`).

## 3. Post-Deployment Initialization Steps (Required Before First Login)

1. **Run PostgreSQL Migrations from Inside the VPC**:
   RDS is in `PRIVATE_ISOLATED` subnets (`publiclyAccessible: false`). Run `backend/migrations/*.sql` (via `npm run db:migrate`) from an in-VPC runner (e.g., AWS CodeBuild project attached to `QueueMitraVpc` or a one-off migration task) using `DATABASE_SECRET_ARN` and `DATABASE_SSL_CA_PATH=backend/certs/rds-global-bundle.pem`. Do **not** run `db:seed` in production.
2. **Bootstrap the Initial `ADMIN` User**:
   Public registration only creates `CITIZEN` or inactive `OFFICER` accounts. After deployment, create the initial Admin user in the Cognito User Pool, add them to the `ADMIN` Cognito group, and insert their corresponding `users` row (`role = 'ADMIN', is_active = true`) in PostgreSQL.
3. **Configure Frontend Environment & Hosting**:
   Set `VITE_API_BASE_URL` (from `ApiBaseUrl` CDK output), `VITE_AWS_REGION=ap-south-1`, `VITE_COGNITO_USER_POOL_ID`, and `VITE_COGNITO_CLIENT_ID` in AWS Amplify Hosting (or your static host) on the domain matching `allowedOrigins`.

## 4. Cost Considerations & Cleanup

Verify current `ap-south-1` pricing before leaving resources running on hackathon credits:
- **Amazon RDS (`db.t4g.micro`, 20 GB gp3)**: Incurs hourly instance + storage charges while running (even when idle). Stop the RDS instance when not testing or destroy the dev stack.
- **Secrets Manager Interface VPC Endpoint** (2 AZs) + **Secrets Manager Secrets** (`QueueMitraDbSecret`, `InternalSyncSecret`): Incur hourly endpoint-AZ charges plus per-secret monthly charges while deployed.
- **NAT Gateways**: Intentionally omitted (`natGateways: 0`) to avoid idle NAT Gateway hourly charges.
- **Enhanced RDS Monitoring**: Disabled (`monitoringInterval: 0`).
- **CloudWatch Logs**: Bounded to 7 days retention in `dev` (30 days in `prod`).
- **Cleanup**: Destroy the dev stack when finished to stop ongoing charges:
  ```bash
  npx --prefix infrastructure cdk destroy
  ```
