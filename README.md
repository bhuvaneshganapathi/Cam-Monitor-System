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
1. Copy `.env.example` to `.env` and populate local secrets and `DATABASE_URL` (local-only credentials).
2. Ensure PostgreSQL is running and database `workforce_demo` exists with a least-privilege application role.
3. Use `infrastructure/scripts/start-demo.ps1` and `infrastructure/scripts/stop-demo.ps1` (added in packaging phase) or start each service individually.
"# Cam-Monitor-System" 
