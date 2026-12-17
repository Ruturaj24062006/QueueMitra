# QueueMitra — Winter-Aware Public Service Queue Management Platform

QueueMitra is an AWS-powered public service queue management platform designed to account for winter weather conditions, travel delays, and dynamic citizen arrival times.

## Project Structure

- `frontend/` — React + TypeScript + Vite + Tailwind CSS web application
- `backend/` — Node.js 22 + TypeScript AWS Lambda handlers, algorithms, and repositories
- `infrastructure/` — AWS CDK (TypeScript) infrastructure-as-code (`ap-south-1`)
- `tests/` — Unit, integration, and end-to-end test suites (Vitest + React Testing Library)
- `docs/` — Architecture, database, API, deployment, and demo documentation

## Quick Commands

```bash
# Start frontend development server
npm run dev:frontend

# Build frontend for production
npm run build:frontend

# Run backend TypeScript checks
npm run check:backend

# Run TypeScript checks across all packages
npm run typecheck

# Synthesize AWS CDK stack
npm run cdk:synth

# Run tests
npm test
```
