DROP INDEX IF EXISTS shares_owner_expires_idx;
DROP INDEX IF EXISTS shares_expires_at_idx;
ALTER TABLE shares DROP COLUMN expires_at;
