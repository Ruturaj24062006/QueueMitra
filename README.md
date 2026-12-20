# QueueMitra — Winter-Aware Public Service Queue Management Platform

QueueMitra is an AWS-powered public service queue management platform that helps citizens book digital tokens, view real-time wait times, receive winter-aware arrival recommendations, and discover nearby alternative facilities—while giving officers live queue control and government administrators platform-wide oversight.

## Live Deployment

- **Web App:** [https://queuemitra.amplify.app](https://queuemitra.amplify.app)

### Reviewer / Judge Admin Login

- **Role:** Government Admin
- **Email:** `ruturajambure@gmail.com`
- **Password:** `Ruturaj@2006`

*(Citizens and Officers can also register directly from the Sign In / Register screen; new Officers require Admin approval before managing queues.)*

---

## Key Capabilities

- **Citizen Portal:** Facility discovery, QR code facility scanning, digital token booking, live queue position & ETA, Open-Meteo winter-aware arrival recommendations, embedded location map & directions, nearby alternative facility recommendations, and in-app/SMS notifications.
- **Officer Portal:** Facility registration, service & operating-hours management, facility QR code generation, one-click queue open/pause/resume/close, call-next & walk-in token management, and no-show handling.
- **Government Admin Portal:** Pending officer approval/deactivation (with Cognito group sync), facility approval/rejection, service category management, and platform activity oversight.

---

## Tech Stack & AWS Architecture

![QueueMitra AWS Serverless Architecture](docs/images/aws-architecture.jpg)

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS — hosted on **AWS Amplify Hosting**
- **Backend:** Node.js 22, TypeScript — **AWS Lambda** behind **Amazon API Gateway (HTTP API)**
- **Database:** **Amazon RDS PostgreSQL 16** (private isolated subnets, `0` NAT Gateways)
- **Auth & Security:** **Amazon Cognito User Pool** (`CITIZEN`, `OFFICER`, `ADMIN` groups), **AWS Secrets Manager** (with Interface VPC Endpoint)
- **Automation & Integrations:** **Amazon EventBridge** (5-minute scheduled no-show & queue cleanup jobs), **Amazon SNS** (optional SMS), **Amazon Location Service** (route/travel calculation), **Open-Meteo** (live weather)
- **Infrastructure as Code:** **AWS CDK** (TypeScript)

---

## Project Structure

- `frontend/` — React + TypeScript + Vite web application
- `backend/` — Node.js 22 + TypeScript AWS Lambda handlers, repositories, algorithms, and SQL migrations
- `infrastructure/` — AWS CDK TypeScript stack (`QueueMitraStack`)
- `tests/` — Unit, integration, live PostgreSQL 16 concurrency, and Playwright E2E tests
- `docs/` — Architecture, database, API, and deployment documentation

---

## Local Development

1. Copy `backend/.env.example` to `backend/.env` and configure local PostgreSQL settings (`DATABASE_HOST`, `DATABASE_PORT`, `DATABASE_NAME`, `DATABASE_USER`, `DATABASE_PASSWORD`).
2. Copy `frontend/.env.example` to `frontend/.env` and set `VITE_API_BASE_URL`.

```bash
# Typecheck across workspace
npm run typecheck

# Run unit tests
npm run test:unit

# Start frontend dev server
npm run dev:frontend

# Build backend & frontend
npm run build:backend
npm run build:frontend

# Synthesize CDK stack
npm run cdk:synth
```
