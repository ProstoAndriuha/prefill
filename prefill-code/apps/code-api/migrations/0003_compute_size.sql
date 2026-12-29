ALTER TABLE threads ADD COLUMN IF NOT EXISTS compute_requested_weight BIGINT NOT NULL DEFAULT 1
    CHECK (compute_requested_weight IN (1,2,4));
