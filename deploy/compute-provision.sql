-- Run with psql as a database administrator in the shared application database.
-- Existing roles prefill_code and prefill_accounts must already exist.
\set ON_ERROR_STOP on
CREATE SCHEMA IF NOT EXISTS prefill_compute AUTHORIZATION prefill_code;
GRANT USAGE, CREATE ON SCHEMA prefill_compute TO prefill_code;
SET ROLE prefill_code;
\ir ../prefill-compute/src/schema.sql
RESET ROLE;
GRANT USAGE ON SCHEMA prefill_compute TO prefill_accounts;
GRANT SELECT, UPDATE (delivered_at) ON prefill_compute.overage_outbox TO prefill_accounts;
