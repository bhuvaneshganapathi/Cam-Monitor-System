# Security Policy & Baseline Controls

## Core Security Boundaries
1. **Authentication & Passwords**: Passwords are hashed with Argon2id. Access tokens are short-lived JWTs; refresh tokens are rotated on use and stored hashed (HMAC/pepper) server-side.
2. **Backend-Enforced RBAC & Tenant Isolation**: All role checks and factory/department scoping are enforced in backend middleware and service/repository queries. Never trust client-supplied `factory_id` without checking user scope.
3. **Service-to-Service Auth**: The Python AI engine authenticates to `POST /api/v1/ai/events` using dedicated service credentials (`x-ai-service-id`, `x-ai-service-token`).
4. **Network & Port Exposure**: Local demo binds `backend` (`127.0.0.1:4000`), `ai-engine` (`127.0.0.1:8000`), and PostgreSQL (`127.0.0.1:5432`) locally. Production deployments must place PostgreSQL and AI/camera networks on private VLANs behind TLS/mTLS and a reverse proxy.
5. **Privacy & OT Safety**:
   - Raw camera frames are processed in memory only by default (`RAW_VIDEO_STORAGE=false`).
   - No facial recognition is performed.
   - Workforce monitoring is strictly read-only with respect to OT/PLC/safety systems.
6. **Secret Management**: Never commit `.env`, private keys, RTSP credentials, or DB dumps. Rotate secrets immediately upon suspected compromise.
