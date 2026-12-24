# Factory Workforce Monitoring System — Requirements, Dependencies & Run Guide

Complete setup, dependency, and execution guide for running the Windows CPU-only proof of concept locally.

---

## 1. Hardware & System Requirements

| Component | Requirement |
| :--- | :--- |
| **OS** | Windows 10 / Windows 11 (64-bit) |
| **CPU / GPU** | Standard multi-core CPU (**no NVIDIA GPU required**; runs CPU-only PyTorch) |
| **RAM** | 8 GB minimum recommended (16 GB recommended when running all 3 services + browser smoothly) |
| **Camera** | Built-in laptop webcam or USB webcam (`CAMERA_INDEX=0` by default) |
| **Disk Space** | ~2.5 GB free (Node modules, Python virtual environment + CPU PyTorch/OpenCV/Ultralytics, PostgreSQL data) |

---

## 2. Software Prerequisites

Install these tools before setting up the repository:

1. **Git** (`2.40+`, verified on `2.56.0`)
2. **Node.js LTS + npm** (verified on `v24.18.0`)
3. **Python 3.11+** (verified on `3.14.6` with CPU PyTorch wheels)
4. **PostgreSQL 16+** (verified on **PostgreSQL 18.4**, running on `127.0.0.1:5432`)
   - *Optional:* Docker Desktop only if you prefer containerized PostgreSQL via `infrastructure/docker-compose.yml` (not needed when local PostgreSQL is installed).

---

## 3. Project Dependencies

### A. Backend (`backend/`)
Runtime dependencies (`backend/package.json`):
- `express` (`^5.3.0`), `cors` (`^2.8.6`), `helmet` (`^9.0.0`), `express-rate-limit` (`^8.7.6`), `dotenv` (`^18.0.10`)
- `socket.io` (`^4.8.4`) — authenticated, room-scoped real-time events
- `@prisma/client` (`^7.10.1`), `@prisma/adapter-pg` (`^7.10.1`), `pg` (`^8.23.1`)
- `argon2` (`^0.45.3`), `jsonwebtoken` (`^9.0.3`), `zod` (`^4.6.7`)

Dev & test dependencies:
- `typescript`, `tsx`, `prisma` (`7.10.1`), `vitest`, `supertest`, `eslint`, `typescript-eslint`, `@types/*`

### B. Frontend (`frontend/`)
Runtime dependencies (`frontend/package.json`):
- `react` (`^19.3.1`), `react-dom` (`^19.3.1`), `react-router-dom` (`^7.18.8`)
- `@tanstack/react-query` (`^5.108.9`), `zustand` (`^5.1.1`), `axios` (`^1.23.0`), `socket.io-client` (`^4.8.4`)
- `recharts` (`^3.11.3`), `lucide-react` (`^1.96.0`), `react-hook-form` (`^7.94.0`), `zod` (`^4.6.7`), `@hookform/resolvers` (`^7.0.27`)

Dev & test dependencies:
- `vite`, `@vitejs/plugin-react`, `tailwindcss`, `@tailwindcss/vite`, `typescript`, `oxlint`, `vitest`, `@testing-library/react`, `@testing-library/jest-dom`, `jsdom`

### C. AI Vision Engine (`ai-engine/requirements.txt`)
Core Python packages:
- `fastapi` (`0.168.4`), `uvicorn[standard]` (`0.58.0`), `pydantic` (`2.14.4`), `pydantic-settings` (`2.16.4`), `python-multipart` (`0.0.37`)
- `opencv-python` (`5.1.0.95`), `numpy` (`2.5.5`), `lap` (`0.5.14`), `scipy` (`1.18.1`)
- `torch` (`2.16.0+cpu`), `torchvision` (`0.29.2+cpu`), `ultralytics` (`8.4.255`)
- `requests` (`2.34.2`), `httpx` (`0.29.0`), `pytest` (`9.2.0`)

---

## 4. First-Time Installation & Setup

### Step 1: Clone the Repository
```powershell
git clone https://github.com/bhuvaneshganapathi/Cam-Monitor-System.git
cd Cam-Monitor-System
```

### Step 2: Create PostgreSQL Role & Database (`workforce_demo`)
Using pgAdmin or `psql` as the `postgres` superuser:
```sql
CREATE ROLE workforce_app LOGIN PASSWORD 'YOUR_LOCAL_DB_PASSWORD';
CREATE DATABASE workforce_demo OWNER workforce_app;
GRANT ALL PRIVILEGES ON DATABASE workforce_demo TO workforce_app;
```
*(You can also edit the password in `infrastructure/scripts/setup-db.sql` and run `"C:\Program Files\PostgreSQL\18\bin\psql.exe" -U postgres -f infrastructure\scripts\setup-db.sql`.)*

### Step 3: Create `.env` Configuration
Copy `.env.example` to `.env` in the repository root and update:
- `DATABASE_URL=postgresql://workforce_app:YOUR_LOCAL_DB_PASSWORD@127.0.0.1:5432/workforce_demo`
  > **Important:** If your PostgreSQL password contains special characters like `@`, `#`, or `:`, URL-encode them in `DATABASE_URL` (for example, `@` → `%40`).
- Generate high-entropy random local secrets for:
  - `JWT_ACCESS_SECRET`
  - `JWT_REFRESH_PEPPER`
  - `AI_SERVICE_TOKEN`

### Step 4: Install Backend Dependencies & Prepare Database
```powershell
cd backend
npm.cmd install
.\node_modules\.bin\prisma.cmd generate
.\node_modules\.bin\prisma.cmd migrate deploy
.\node_modules\.bin\tsx.cmd prisma\seed.ts
cd ..
```
After `seed.ts` completes, it prints the seeded `Camera ID`. Copy that UUID into `.env` under `CAMERA_ID=<seeded-camera-uuid>` so the AI engine links events to `CAM-WEBCAM-01` automatically.

### Step 5: Install Frontend Dependencies
```powershell
cd frontend
npm.cmd install
cd ..
```

### Step 6: Create Python Virtual Environment & Install AI Dependencies
```powershell
cd ai-engine
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
cd ..
```
*(On first run of YOLO inference, `yolo11n.pt` (~5.4 MB) automatically downloads into `ai-engine/models/`.)*

---

## 5. How to Run the Application

### Option A: One-Command Windows Startup (Recommended)
From the repository root:
```powershell
powershell -ExecutionPolicy Bypass -File infrastructure\scripts\start-demo.ps1
```
*(Pass `-SkipSeed` on subsequent runs if you want to skip re-running the idempotent seed, or `-CheckOnly` to validate prerequisites, `.env`, ports, and PostgreSQL connectivity without launching services.)*

Service URLs once healthy:
- **Frontend UI:** http://127.0.0.1:5173
- **Backend API:** http://127.0.0.1:4000 (`GET /health`, `/api/v1/health`)
- **AI Vision Engine:** http://127.0.0.1:8000 (`GET /health`, `/docs`)

To stop all services cleanly:
```powershell
powershell -ExecutionPolicy Bypass -File infrastructure\scripts\stop-demo.ps1
```

### Option B: Manual 3-Terminal Startup
- **Terminal 1 (Backend):**
  ```powershell
  cd backend
  npm.cmd run dev
  ```
- **Terminal 2 (AI Engine):**
  ```powershell
  cd ai-engine
  .\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
  ```
- **Terminal 3 (Frontend):**
  ```powershell
  cd frontend
  npm.cmd run dev
  ```

---

## 6. Local Demo Credentials & Workflow

All seeded local-only demo accounts share the initial password `LocalDemo#2026!` (change before any shared or production use):

| Role | Email | Capabilities |
| :--- | :--- | :--- |
| `SUPER_ADMIN` | `superadmin@local.demo` | Global factories, users, policies, audit, reports |
| `FACTORY_ADMIN` | `factoryadmin@local.demo` | Assigned factory administration & reports |
| `SUPERVISOR` | `supervisor@local.demo` | Track verification, timers, alert review, team & individual reports |
| `SYSTEM_OPERATOR` | `operator@local.demo` | Camera & AI health/diagnostics |
| `WORKER` | `worker1@local.demo`, `worker2@local.demo` | Own attendance, timer, individual report download & disputes only |

### Recommended Usage Flow
1. **Employee Registry (`/workers`):** Register employees, edit stations/shifts, issue badges, and manage check-in/out.
2. **Multi-Person Live Camera (`/live-camera`):** Click **Start Webcam** to track 1 or more people simultaneously with YOLO11n + ByteTrack temporary IDs (`track-1`, `track-2`, ...). Use **Verify & Start Timer** to bind each track to a registered employee and start their independent server-authoritative timer.
3. **Alert Review (`/alerts`):** Review `POSSIBLE_INACTIVITY` warnings—confirm stationary work (keeps timer `ACTIVE`) or confirm inactivity under policy (requires reason and records audit log).
4. **Team & Individual Reports (`/reports` and `/workers/:id`):** View daily/weekly/monthly breakdowns and download **All Employees CSV**, **Individual Employee CSV**, or **Print / Save PDF**.

---

## 7. Running Tests & Benchmarks

```powershell
# Backend lint, TypeScript build, and Vitest suite (includes live PostgreSQL scenarios)
cd backend
npm.cmd run lint
npm.cmd run build
npm.cmd test

# Frontend lint, production build, and Vitest suite
cd ..\frontend
npm.cmd run lint
npm.cmd run build
npm.cmd test

# AI Engine pytest suite & CPU YOLO+ByteTrack benchmark
cd ..\ai-engine
.\.venv\Scripts\python.exe -m pytest -v
$env:PYTHONPATH="."; .\.venv\Scripts\python.exe scripts\benchmark_cpu.py
```

---

## 8. Troubleshooting

- **PowerShell blocks `npm` (`PSSecurityException`):** Use `npm.cmd` instead of `npm`, or run scripts with `powershell -ExecutionPolicy Bypass -File ...`.
- **PostgreSQL `P1000` / password auth error:** Ensure `workforce_app` password matches `DATABASE_URL` in `.env` and special characters like `@` are percent-encoded (`%40`).
- **Port already in use (`4000`, `8000`, `5173`):** Run `infrastructure\scripts\stop-demo.ps1`.
- **Webcam not opening:** Close other apps using the camera (Zoom, Teams, Camera app) or test another `CAMERA_INDEX` (`0`, `1`) in the Live Camera selector or `.env`.
