-- ============================================================================
-- Cash.ew - the application database role (cashew_app)
--
-- Hand-written (NOT generated). Run it ONCE, BEFORE database/schema.sql, as the admin role
-- (`postgres` in the Supabase SQL Editor). Safe to run again: it updates the role in place.
--
-- BEFORE YOU RUN IT: replace the password on the line marked  <<< CHANGE ME  with a long random one, for example
--     openssl rand -base64 36 | tr '+/' '-_' | tr -d '='
-- The script refuses to run while the placeholder is still there. Use that same password in DATABASE_URL.
-- The Supabase SQL Editor keeps a history of what you run: delete this snippet afterwards (the password is in it).
--
-- What the role is allowed to do - and what it is not:
--   LOGIN, but NOT superuser / CREATEDB / CREATEROLE / REPLICATION / BYPASSRLS. It owns nothing, so it cannot change the schema.
--   Table privileges are granted per table by database/schema.sql (no UPDATE / DELETE on the append-only ledger and audit trail).
--   Timeouts below apply to every connection of this role, also through the pooler (a session setting would not survive it).
-- ============================================================================

DO $do$
DECLARE
  app_password text := 'CHANGE-ME-BEFORE-RUNNING';  -- <<< CHANGE ME (20+ characters, never commit the real value)
BEGIN
  IF app_password = 'CHANGE-ME-BEFORE-RUNNING' OR length(app_password) < 20 THEN
    RAISE EXCEPTION 'Set a real password (20+ characters) on the line marked "CHANGE ME" before running this script';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cashew_app') THEN
    EXECUTE format('ALTER ROLE cashew_app WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT', app_password);
  ELSE
    EXECUTE format('CREATE ROLE cashew_app WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT', app_password);
  END IF;
END
$do$;

-- Bounds for runaway work (the server also sets a per-transaction statement timeout).
ALTER ROLE cashew_app SET statement_timeout = '15s';
ALTER ROLE cashew_app SET lock_timeout = '10s';
ALTER ROLE cashew_app SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE cashew_app SET search_path = public;
ALTER ROLE cashew_app SET default_transaction_isolation = 'read committed';

GRANT USAGE ON SCHEMA public TO cashew_app;
