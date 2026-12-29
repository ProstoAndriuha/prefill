-- Shared account entitlements. Compute resets each calendar month in UTC, including annual plans.
ALTER TABLE plans ADD COLUMN compute_hours_monthly BIGINT NOT NULL DEFAULT 5 CHECK (compute_hours_monthly > 0);

INSERT INTO plans (id, name, storage_limit_bytes, compute_hours_monthly, price_monthly_cents, price_yearly_cents)
VALUES ('personal', 'Personal', 107374182400, 100, 500, 5000),
       ('pro', 'Pro', 536870912000, 500, 1500, 15000);
-- Existing prefill subscribers retain their paid entitlement and existing Polar subscription.
UPDATE users SET plan_id = 'personal' WHERE plan_id = 'prefill';
DELETE FROM plans WHERE id = 'prefill';
