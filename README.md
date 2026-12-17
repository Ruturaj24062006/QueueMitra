# QueueMitra — Winter-Aware Public Service Queue Management Platform

QueueMitra is an AWS-powered public service queue management platform for India designed to account for winter weather conditions, travel delays, and dynamic citizen arrival times.

## Project Structure

- `frontend/` — React 18 + TypeScript + Vite + Tailwind CSS web application
- `backend/` — Node.js 22 + TypeScript AWS Lambda handlers, middleware, validators, and PostgreSQL (`pg`) database pool
- `infrastructure/` — AWS CDK (TypeScript) infrastructure-as-code (`ap-south-1`): VPC, RDS PostgreSQL, Secrets Manager, Cognito, API Gateway HTTP API, Lambda, EventBridge, SNS, CloudWatch
- `tests/` — Unit, integration, and end-to-end test suites (Vitest + React Testing Library)
- `docs/` — Architecture, database, API, deployment, and demo documentation

## Local Development Setup

1. Copy `backend/.env.example` to `backend/.env` and configure local PostgreSQL variables (`DATABASE_HOST`, `DATABASE_PORT`, `DATABASE_NAME`, `DATABASE_USER`, `DATABASE_PASSWORD`) when developing without AWS Secrets Manager.
2. Never commit `.env` files or database passwords.

## Quick Commands

```bash
# Backend typecheck, build, and unit tests
npm run check:backend
npm run build:backend
npm test

# Infrastructure typecheck and CDK synthesis
npm --prefix infrastructure run typecheck
npm run cdk:synth

# Frontend dev server and build
npm run dev:frontend
npm run build:frontend

# TypeScript check across all packages
npm run typecheck
```
