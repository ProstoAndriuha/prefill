-- One durable, atomically published catalog per database schema.
-- Only the current lease owner may replace the last known good snapshot.
CREATE TABLE gutenberg_catalog (
    singleton           BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    version             TEXT,
    index_bytes         BYTEA,
    source_url          TEXT,
    source_sha256       TEXT,
    records             INTEGER,
    published_at        TIMESTAMPTZ,
    next_refresh_at     TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 days'),
    lease_token         UUID,
    lease_until         TIMESTAMPTZ,
    failures            INTEGER NOT NULL DEFAULT 0 CHECK (failures >= 0),
    last_error          TEXT,
    CHECK ((lease_token IS NULL) = (lease_until IS NULL)),
    CHECK (
        (version IS NULL AND index_bytes IS NULL AND records IS NULL AND published_at IS NULL)
        OR (version IS NOT NULL AND index_bytes IS NOT NULL AND records IS NOT NULL
            AND published_at IS NOT NULL AND source_url IS NOT NULL AND source_sha256 IS NOT NULL)
    )
);
INSERT INTO gutenberg_catalog (singleton) VALUES (TRUE);
