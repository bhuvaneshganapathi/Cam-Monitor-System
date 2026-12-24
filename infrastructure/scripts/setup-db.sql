-- Run as PostgreSQL superuser (e.g. psql -U postgres -f infrastructure/scripts/setup-db.sql)
-- Replace CHANGE_ME_LOCAL_ONLY with a strong local-only password matching .env DATABASE_URL.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'workforce_app') THEN
    CREATE ROLE workforce_app LOGIN PASSWORD 'CHANGE_ME_LOCAL_ONLY';
  END IF;
END
$$;

SELECT 'CREATE DATABASE workforce_demo OWNER workforce_app'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'workforce_demo')\gexec

GRANT ALL PRIVILEGES ON DATABASE workforce_demo TO workforce_app;
