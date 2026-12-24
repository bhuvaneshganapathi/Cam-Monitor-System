# Security Model

## Authentication & Sessions
- **Password hashing:** Argon2id with reviewed parameters.
- **Tokens:** Short-lived JWT access tokens (`JWT_ACCESS_TTL_SECONDS`, default 900s) and rotating refresh tokens stored as salted/peppered hashes server-side (`refresh_tokens`).
- **Revocation:** Refresh tokens are revoked on logout, password change, token reuse detection, or administrative suspension.
- **MFA:** Supported for `SUPER_ADMIN`, `FACTORY_ADMIN`, and `SUPERVISOR`.

## Authorization & Tenant Isolation
- RBAC is enforced in backend middleware and service/repository queries.
- Every factory-scoped query constrains results by the authenticated user's authorized `factory_id` (and `department_id` where scoped).
- Workers (`WORKER` role) may only read their own attendance, timer, activity history, and submit disputes.

## Service-to-Service Auth
- `POST /api/v1/ai/events` uses dedicated AI node credentials (`x-ai-service-id`, `x-ai-service-token`), rejects stale timestamps beyond `AI_EVENT_MAX_AGE_SECONDS`, and deduplicates by `eventId`.
