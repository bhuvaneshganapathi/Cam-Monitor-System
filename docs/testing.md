# Testing & Acceptance Verification

## Automated Test Suites
- **Backend (`backend/`)**: `npm.cmd run lint`, `npm.cmd run build`, `npm.cmd test` (Vitest + Supertest covering health, DB migration integrity rules, JWT/RBAC/factory isolation, timer state machine, safeguards, and AI/alerts/reports validation).
- **AI Engine (`ai-engine/`)**: `.venv\Scripts\python.exe -m pytest -v` (FastAPI health/endpoints, RTSP secret redaction, ROI micro-motion, stationary-work safeguards, identity expiry, offline event buffering).
- **Frontend (`frontend/`)**: `npm.cmd run lint`, `npm.cmd run build`, `npm.cmd test` (Vitest + Testing Library covering auth redirects, role-scoped navigation, and duration formatting).

## Manual Demo Scenarios
1. **Single worker**: Check in, start webcam, verify track to worker, start/observe timer.
2. **Multiple workers**: Track 2+ people simultaneously with distinct temporary track IDs and independent timers.
3. **Review workflow**: Trigger `POSSIBLE_INACTIVITY` warning, confirm stationary work (timer remains `ACTIVE`), or confirm inactivity pause under policy.
4. **Resilience**: Stop/disconnect webcam or AI engine; verify `CAMERA_OFFLINE` / `AI_SERVICE_OFFLINE` alert without automatic timer pause.
5. **Persistence**: Restart backend (`stop-demo.ps1` / `start-demo.ps1`) and verify exact timer recovery from PostgreSQL `work_intervals`.
