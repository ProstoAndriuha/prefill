-- Expiry support to shares: allow owners to set an optional deadline for shared links.
-- NULL means indefinite; specific timestamp means the link expires at that time.
ALTER TABLE shares ADD COLUMN expires_at TIMESTAMPTZ NULL;

-- Index for efficient queries filtering by expiry
CREATE INDEX shares_expires_at_idx ON shares (expires_at);

-- Composite index for queries that need both owner and expiry (optional, for optimization)
CREATE INDEX shares_owner_expires_idx ON shares (owner_id, expires_at);
