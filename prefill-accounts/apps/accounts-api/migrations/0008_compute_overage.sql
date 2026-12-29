-- A separate metered subscription keeps existing fixed-price subscriptions unchanged.
ALTER TABLE users
    ADD COLUMN compute_overage_subscription_id TEXT UNIQUE,
    ADD COLUMN compute_overage_active BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN compute_overage_cap_cents BIGINT NOT NULL DEFAULT 0 CHECK (compute_overage_cap_cents BETWEEN 0 AND 100000),
    ADD COLUMN compute_overage_pending_cap_cents BIGINT NOT NULL DEFAULT 0 CHECK (compute_overage_pending_cap_cents BETWEEN 0 AND 100000),
    ADD COLUMN compute_overage_request_id UUID,
    ADD COLUMN compute_overage_checkout_url TEXT,
    ADD COLUMN compute_overage_event_at BIGINT NOT NULL DEFAULT 0;
