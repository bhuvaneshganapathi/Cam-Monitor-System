# Factory Workforce Monitoring System

AI-assisted workforce activity and work-time monitoring platform (Windows CPU-only webcam PoC with enterprise CCTV/RTSP & edge AI migration architecture).

## Operating Principles
- **Decision support, not automated productivity judgment:** Low movement is not proof of inactivity. Legitimate stationary work (assembly, machine operation, quality inspection) is respected; `UNKNOWN` and `REVIEW_REQUIRED` states and camera/AI outages never auto-pause timers.
- **No facial recognition:** Temporary ByteTrack IDs are session-scoped and mapped to workers through verified association.
- **Server-authoritative timers:** PostgreSQL + Node API own all work sessions, active intervals (`work_intervals`), and state transitions (`timer_events`).

## Repository Structure
- `frontend/` — React + TypeScript + Vite dashboard & live monitoring UI
- `backend/` — Node.js + Express + TypeScript + Prisma + Socket.IO API & timer authority
- `ai-engine/` — Python + FastAPI + OpenCV + Ultralytics YOLO + ByteTrack vision service
- `infrastructure/` — Reverse proxy, Docker Compose, monitoring, and edge deployment assets
- `docs/` — Architecture, database, API, AI pipeline, timer logic, security, deployment, testing, and enterprise migration documentation

## Quick Start (Windows Local Demo)
See [`docs/SETUP_AND_RUN_GUIDE.md`](docs/SETUP_AND_RUN_GUIDE.md) for full hardware/software requirements, exact dependencies, PostgreSQL setup, and testing commands.

1. Copy `.env.example` to `.env` and populate local secrets and `DATABASE_URL` (local-only credentials).
2. Create the `workforce_app` role and `workforce_demo` database in PostgreSQL using `infrastructure/scripts/setup-db.sql`.
3. Install dependencies in `backend/`, `frontend/`, and `ai-engine/` (see `docs/SETUP_AND_RUN_GUIDE.md`), then run `infrastructure/scripts/start-demo.ps1` (and `stop-demo.ps1` to stop).
"# Cam-Monitor-System" 
