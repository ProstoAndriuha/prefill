-- Expiry support to shares: allow owners to set an optional deadline for shared links.
-- NULL means indefinite; specific timestamp means the link expires at that time.
ALTER TABLE shares ADD COLUMN expires_at TIMESTAMPTZ NULL;
