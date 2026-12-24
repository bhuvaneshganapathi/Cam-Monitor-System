# API & Real-Time Event Contract (`/api/v1`)

All REST endpoints are mounted under `/api/v1`, validated with Zod, and return structured errors `{ error: { code, message, details?, requestId } }`.

## Endpoints
- **Health:** `GET /health`, `GET /api/v1/health`
- **Auth:** `POST /api/v1/auth/login`, `POST /api/v1/auth/refresh`, `POST /api/v1/auth/logout`, `GET /api/v1/auth/me`
- **Workers & Badges:** `GET/POST /api/v1/workers`, `GET/PATCH /api/v1/workers/:id`, `POST /api/v1/workers/:id/badges`
- **Attendance:** `POST /api/v1/attendance/check-in`, `POST /api/v1/attendance/check-out`
- **Timers & History:** `GET /api/v1/workers/:id/timer`, `/activity`, `/history`; `POST /api/v1/timers/start`, `/pause`, `/resume`, `/break`, `/stop`, `/correct`
- **Cameras & Associations:** `GET/POST/PATCH /api/v1/cameras`, `POST /api/v1/cameras/:id/verify-track`
- **Alerts:** `GET /api/v1/alerts`, `POST /api/v1/alerts/:id/acknowledge`, `POST /api/v1/alerts/:id/resolve`
- **AI Ingestion:** `POST /api/v1/ai/events` (service-authenticated via `x-ai-service-id` / `x-ai-service-token`)
- **Reports:** `GET /api/v1/reports/daily`, `/weekly`, `/monthly` (with `?format=csv`)

## Socket.IO Events
Authenticated handshake, scoped to factory/department/role/worker rooms:
- `worker:status_updated`
- `worker:timer_updated`
- `worker:activity_detected`
- `worker:inactivity_warning`
- `worker:timer_paused`
- `worker:timer_resumed`
- `camera:online`
- `camera:offline`
- `alert:created`
- `alert:acknowledged`
