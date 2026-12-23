-- Opaque monotonic revision for optimistic concurrency on shared snapshot updates.
ALTER TABLE shares ADD COLUMN IF NOT EXISTS revision BIGINT NOT NULL DEFAULT 1;
