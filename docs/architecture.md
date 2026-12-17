# QueueMitra Architecture

## 1. AWS Infrastructure Architecture (`ap-south-1`)

QueueMitra is deployed in **ap-south-1 (Mumbai)** using **AWS CDK (TypeScript)**:

- **Amazon Cognito**: User Pool, Web App Client, and RBAC groups (`ADMIN`, `OFFICER`, `CITIZEN`).
- **Amazon API Gateway HTTP API**: Public `GET /health` route and a Cognito JWT authorizer prepared for `/api/account/*`, `/api/citizen/*`, `/api/officer/*`, and `/api/admin/*`.
- **AWS Lambda (Node.js 22)**: Serverless API and job handlers with least-privilege IAM roles and CloudWatch Log Groups.
- **Amazon VPC**: 2 Availability Zones with Public and Private Isolated subnets (`natGateways: 0` to avoid idle NAT costs in the MVP).
- **Amazon RDS PostgreSQL 16**: Placed in Private Isolated subnets (`publiclyAccessible: false`), encrypted at rest, and reachable on port `5432` **only** from the backend Lambda security group.
- **AWS Secrets Manager**: Auto-generates and stores the RDS `queuemitra_admin` credentials.
- **Amazon EventBridge & Amazon SNS**: EventBus and Notification Topic foundations for scheduled jobs and optional alerts.
- **Amazon CloudWatch**: Lambda logs, API Gateway access logs, and RDS PostgreSQL logs/metrics.

## 2. Networking Options for External Weather API Calls

Because the MVP VPC uses `natGateways: 0` to save ~$32/month in idle NAT Gateway charges:

1. **Option A (Recommended for MVP)**: Keep external weather-fetching Lambdas **outside the VPC** (they have direct internet access at $0 extra networking cost) and pass weather data into EventBridge/RDS via a non-VPC or decoupled step, **or**
2. **Option B**: Add a **Secrets Manager Interface VPC Endpoint** (~$7.20/month per AZ) if VPC-attached Lambdas need Secrets Manager without NAT, or a **NAT Gateway** (~$32/month + data processing) if VPC-attached Lambdas must call external HTTPS APIs directly.

## 3. Backend Request–Response Flow

1. **API Gateway** receives the HTTP request and validates the **Cognito JWT** on protected routes.
2. **Lambda Handler (`handlers/`)** invokes **Middleware (`middleware/auth.ts`)** to extract `AuthenticatedUser` and enforce role permissions.
3. **Validators (`validators/`)** validate inputs with **Zod**.
4. **Repositories (`repositories/db.ts`)** obtain a cached `pg` connection pool (loading credentials from **Secrets Manager** in AWS or local env vars in development) and query **Amazon RDS PostgreSQL**.
5. **Response & Error Utilities (`utils/response.ts`, `utils/errors.ts`)** return a consistent JSON envelope (`success`, `message`, `data` or `error`, `timestamp`).
