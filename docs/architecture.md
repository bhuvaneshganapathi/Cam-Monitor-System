# System Architecture

## Overview
The Factory Workforce Monitoring System is divided into four core boundaries:
1. **Frontend (`frontend/`)**: React + TypeScript + Vite operator, supervisor, admin, system operator, and worker UI. Never owns authoritative timer state.
2. **Backend API & Timer Authority (`backend/`)**: Node.js + Express + TypeScript + Prisma + Socket.IO. Enforces RBAC, factory/department isolation, timer state transitions, event idempotency, and audit logging.
3. **AI Vision Service (`ai-engine/`)**: Python + FastAPI + OpenCV + Ultralytics YOLO + ByteTrack. Captures frames in memory, tracks temporary IDs, computes temporal activity evidence, and emits signed/authenticated events to the backend.
4. **PostgreSQL**: System of record for factories, departments, workstations, workers, badges, attendance, sessions, work intervals, timer events, alerts, and append-only audit logs.

## Deployment Boundaries
- AI frame capture and inference run separately from the business API so frame processing cannot block API requests.
- Camera credentials live only on the AI/edge host, never in browser bundles.
- PostgreSQL and AI internal control endpoints are never exposed publicly.
- Monitoring is read-only with respect to factory OT/PLC/safety systems.
