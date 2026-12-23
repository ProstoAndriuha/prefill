-- Shared cache for public catalog responses. Keys are SHA-256 digests; query text
-- and account identifiers never appear in this table.
CREATE TABLE IF NOT EXISTS book_discovery_cache (
    cache_key bytea PRIMARY KEY CHECK (octet_length(cache_key) = 32),
    payload bytea,
    payload_bytes integer NOT NULL DEFAULT 0 CHECK (payload_bytes BETWEEN 0 AND 33554432),
    fresh_until timestamptz,
    stale_until timestamptz,
    failure_status integer,
    retry_until timestamptz,
    lease_token uuid,
    lease_until timestamptz,
    touched_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (payload_bytes = coalesce(octet_length(payload), 0)),
    CHECK ((lease_token IS NULL) = (lease_until IS NULL)),
    CHECK (failure_status IS NULL OR failure_status IN (400, 404, 429, 502, 503))
);

CREATE INDEX IF NOT EXISTS book_discovery_cache_touched
    ON book_discovery_cache (touched_at);
