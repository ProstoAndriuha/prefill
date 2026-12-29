CREATE TABLE IF NOT EXISTS prefill_compute.runs (
    id uuid PRIMARY KEY, user_id uuid NOT NULL, app text NOT NULL, resource_id uuid NOT NULL,
    weight bigint NOT NULL CHECK(weight IN (1,2,4)), month_start date NOT NULL,
    state text NOT NULL CHECK(state IN ('starting','running','stopping','finished')),
    reserved_seconds bigint NOT NULL CHECK(reserved_seconds >= 0),
    charged_seconds bigint NOT NULL DEFAULT 0 CHECK(charged_seconds >= 0),
    included_seconds bigint NOT NULL DEFAULT 0,
    cycle_start timestamptz NOT NULL, cycle_end timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(), deadline timestamptz NOT NULL, ended_at timestamptz, stopping_at timestamptz
);
CREATE INDEX IF NOT EXISTS compute_user_month ON prefill_compute.runs(user_id,month_start);
CREATE UNIQUE INDEX IF NOT EXISTS compute_resource_active ON prefill_compute.runs(app,resource_id)
    WHERE state IN ('starting','running','stopping');
CREATE TABLE IF NOT EXISTS prefill_compute.disks (
    app text NOT NULL, resource_id uuid NOT NULL, user_id uuid NOT NULL,
    retention_hours bigint NOT NULL, expires_at timestamptz,
    weight bigint NOT NULL DEFAULT 1 CHECK(weight IN (1,2,4)), deleting boolean NOT NULL DEFAULT false,
    PRIMARY KEY(app,resource_id)
);

CREATE TABLE IF NOT EXISTS prefill_compute.overage_outbox (
    id uuid PRIMARY KEY, user_id uuid NOT NULL, seconds bigint NOT NULL CHECK(seconds > 0),
    created_at timestamptz NOT NULL DEFAULT now(), delivered_at timestamptz
);

ALTER TABLE prefill_compute.runs ADD COLUMN IF NOT EXISTS cycle_start timestamptz;
ALTER TABLE prefill_compute.runs ADD COLUMN IF NOT EXISTS cycle_end timestamptz;
UPDATE prefill_compute.runs SET
    cycle_start=month_start::timestamp AT TIME ZONE 'UTC',
    cycle_end=(month_start + interval '1 month')::timestamp AT TIME ZONE 'UTC'
    WHERE cycle_start IS NULL OR cycle_end IS NULL;
ALTER TABLE prefill_compute.runs ALTER COLUMN cycle_start SET NOT NULL;
ALTER TABLE prefill_compute.runs ALTER COLUMN cycle_end SET NOT NULL;
CREATE INDEX IF NOT EXISTS compute_user_cycle ON prefill_compute.runs(user_id,cycle_start);
