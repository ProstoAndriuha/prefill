-- One row per provider and request class, or per authenticated user. All
-- instances use the database clock and update these rows atomically.
CREATE TABLE discovery_limits (
    scope TEXT PRIMARY KEY,
    window_start TIMESTAMPTZ NOT NULL,
    hits BIGINT NOT NULL CHECK (hits >= 0),
    next_at TIMESTAMPTZ NOT NULL,
    blocked_until TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

-- User rows are removed after a day of inactivity.
CREATE INDEX discovery_limits_updated_at ON discovery_limits (updated_at)
    WHERE scope LIKE 'user:%';
