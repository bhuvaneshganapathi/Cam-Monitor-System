# Deployment & Windows Demo Guide

## Local Windows Demo Setup
1. Ensure PostgreSQL, Node.js LTS, and Python 3.11+ are installed.
2. Create the local database and least-privilege `workforce_app` role using `infrastructure/scripts/setup-db.sql`.
3. Copy `.env.example` to `.env`, set `DATABASE_URL`, and generate high-entropy local secrets for `JWT_ACCESS_SECRET`, `JWT_REFRESH_PEPPER`, and `AI_SERVICE_TOKEN`.
4. Run `powershell -ExecutionPolicy Bypass -File infrastructure\scripts\start-demo.ps1`.
5. Open `http://127.0.0.1:5173`.
6. Stop all services cleanly with `powershell -ExecutionPolicy Bypass -File infrastructure\scripts\stop-demo.ps1`.

## Troubleshooting
- **PowerShell script policy**: Use `-ExecutionPolicy Bypass` or `npm.cmd` in terminal.
- **Port conflict**: Run `stop-demo.ps1` or inspect listeners on ports `4000`, `8000`, and `5173`.
- **Database unreachable**: Confirm Windows service `postgresql-x64-*` is running and `.env` matches your `workforce_app` password.
