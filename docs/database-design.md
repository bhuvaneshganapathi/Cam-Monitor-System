# Database Design

PostgreSQL is the system of record, managed via Prisma (`backend/prisma/schema.prisma`).

## Key Principles
- UUID primary keys (`@id @default(uuid())`) and explicit foreign key constraints.
- All timestamps stored in UTC (`DateTime @db.Timestamptz(6)`).
- Explicit status enums across attendance, work sessions, intervals, activity events, alerts, and camera health.
- Partial unique indexes enforced via SQL migrations:
  - At most one open `work_session` per `worker_id` (`ended_at IS NULL`).
  - At most one open active `work_interval` per `work_session_id` (`ended_at IS NULL AND interval_type = 'ACTIVE'`).
- `JSONB` used only for variable evidence metadata (`evidence_json`, `zone_config`, `polygon_config`, `before_json`, `after_json`), never for join keys.
