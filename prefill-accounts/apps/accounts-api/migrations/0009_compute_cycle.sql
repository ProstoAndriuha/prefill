ALTER TABLE users ADD COLUMN compute_cycle_anchor_at TIMESTAMPTZ;

-- Existing subscriptions retain their renewal anniversary. Fall back to account creation
-- only when Polar has not supplied a renewal date.
UPDATE users SET compute_cycle_anchor_at = COALESCE(
    CASE WHEN plan_interval = 'year' THEN plan_renews_at - INTERVAL '1 year'
         WHEN plan_interval = 'month' THEN plan_renews_at - INTERVAL '1 month' END,
    created_at
) WHERE plan_id <> 'free';
