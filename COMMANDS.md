Open Docker Desktop and wait until it shows Engine running.
Terminal 1 — Start PostgreSQL 16 and the local backend (http://127.0.0.1:3001):
powershell
cd D:\Projects\QueueMitra
npm run db:test:up
npm --prefix backend exec -- tsx tests/e2e/localE2eServer.ts
Terminal 2 — Start the frontend pointing to the local backend:
powershell
cd D:\Projects\QueueMitra
$env:VITE_API_BASE_URL = "http://127.0.0.1:3001"
npm run dev:frontend
Open http://localhost:5173/login.
Local demo accounts (Password: TestPassword!123):
Citizen: citizen1.e2e@queuemitra.test
Officer: officer.e2e@queuemitra.test
Admin: admin.e2e@queuemitra.test
When done with local DB:
powershell
npm run db:test:down


Open http://localhost:5173/login.
Local demo accounts (Password: TestPassword!123):
Citizen: citizen1.e2e@queuemitra.test
Officer: officer.e2e@queuemitra.test
Admin: admin.e2e@queuemitra.test