Those errors happened for two reasons:
1. **Docker Desktop is not running** (`dockerDesktopLinuxEngine: The system cannot find the file specified`), so `npm run db:test:up` could not start PostgreSQL.
2. **`db:migrate` and `db:seed` need PostgreSQL running + DB environment variables** (`DATABASE_HOST`, `DATABASE_USER`, `DATABASE_PASSWORD`), which are not set in your terminal yet.

---

### How to Start the Full Project Locally (Step by Step)

#### Step 1: Start Docker Desktop
1. Open the **Docker Desktop** app on Windows.
2. Wait until the bottom-left status says **Engine running** (green).

#### Step 2: Start Local PostgreSQL 16
In PowerShell (`D:\Projects\QueueMitra`):
```powershell
npm run db:test:up
```

#### Step 3: Start the Local Backend Server (Terminal 1)
Run this in **Terminal 1** (it automatically connects to PostgreSQL 16, runs all migrations, seeds demo users/facilities, and starts the API on `http://127.0.0.1:3001`):
```powershell
npm --prefix backend exec -- tsx tests/e2e/localE2eServer.ts
```

#### Step 4: Start the Frontend (Terminal 2)
Open a **second PowerShell terminal** in `D:\Projects\QueueMitra` and run:
```powershell
$env:VITE_API_BASE_URL = "http://127.0.0.1:3001"
npm run dev:frontend
```
Then open **`http://localhost:5173`** in your browser.

---

### Demo Login Accounts (Password: `TestPassword!123`)
- **Citizen**: `citizen1.e2e@queuemitra.test`
- **Officer**: `officer.e2e@queuemitra.test`
- **Admin**: `admin.e2e@queuemitra.test`

---

*(Optional: If you want to run `npm run db:migrate:status` / `npm run db:migrate` / `npm run db:seed` manually while `npm run db:test:up` is running, set these env vars in PowerShell first:)*
```powershell
$env:DATABASE_HOST = "127.0.0.1"
$env:DATABASE_PORT = "5433"
$env:DATABASE_NAME = "queuemitra_test"
$env:DATABASE_USER = "queuemitra_dev"
$env:DATABASE_PASSWORD = "queuemitra_local_pw"
``




Step 1: Open PowerShell
Go to your project infrastructure directory:
cd D:\Projects\QueueMitra\infrastructure

Step 2: Run deployment
npx cdk deploy QueueMitraStack -c env=dev