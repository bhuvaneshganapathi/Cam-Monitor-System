# Timer Engine Logic & State Machine

## States
- `NOT_STARTED`: Shift/attendance exists, active work has not started.
- `ACTIVE`: An open `work_interval` (`ended_at = NULL`) is recording active work time.
- `IDLE_PENDING`: Possible inactivity observed; waiting for validation window or supervisor review.
- `PAUSED_INACTIVE`: Paused via policy-validated inactivity event or supervisor action.
- `ON_BREAK`: Authorised break interval (kept distinct from inactivity).
- `REVIEW_REQUIRED`: Ambiguous or uncertain condition awaiting supervisor decision; preserves current timer state.
- `COMPLETED`: Work session closed.

## Invariants
1. Backend and PostgreSQL are the sole authority for timer state and elapsed active seconds.
2. Each `work_session` may have at most one open active `work_interval` (`ended_at IS NULL`), enforced by a partial unique index and row locking.
3. Transitions use idempotency keys (`timer_events.idempotency_key`) to prevent duplicate state changes.
4. `UNKNOWN`, `AMBIGUOUS` identity, camera-offline, and AI-offline events **never** automatically pause a worker timer.
5. Backend restarts recover exact active timers from persisted `work_sessions` and `work_intervals`.
