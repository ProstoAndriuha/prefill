use super::*;

pub const IDLE_SECONDS: i64 = 300;

pub const OVERAGE_MICROS_PER_HOUR: i64 = 40_000;

#[derive(Clone, Copy, Debug, Serialize)]
pub struct Limits {
    pub hours_monthly: i64,
    pub concurrent: i64,
    pub timeout_minutes: i64,
    pub retained_disks: i64,
    pub retention_hours: i64,
    pub max_weight: i64,
}

impl Limits {
    pub fn for_plan(plan: &Plan) -> Self {
        let (concurrent, timeout_minutes, retained_disks, retention_hours, max_weight) =
            match plan.id.as_str() {
                "pro" => (20, 180, 50, 336, 4),
                "personal" | "prefill" => (10, 180, 15, 168, 1),
                _ => (2, 60, 1, 24, 1),
            };
        Self {
            hours_monthly: plan.compute_hours_monthly.max(0),
            concurrent,
            timeout_minutes,
            retained_disks,
            retention_hours,
            max_weight,
        }
    }
}

#[derive(Debug)]
pub enum Error {
    Db(sqlx::Error),
    Limit(&'static str),
}

impl From<sqlx::Error> for Error {
    fn from(e: sqlx::Error) -> Self {
        Self::Db(e)
    }
}

pub async fn initialize(db: &PgPool) -> Result<(), sqlx::Error> {
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='prefill_compute')",
    )
    .fetch_one(db)
    .await?;
    if !exists {
        sqlx::query("CREATE SCHEMA prefill_compute")
            .execute(db)
            .await?;
    }
    // Avoid repeated DDL locks on an already provisioned production schema.
    let ready: bool = sqlx::query_scalar(
        "SELECT to_regclass('prefill_compute.overage_outbox') IS NOT NULL
          AND to_regclass('prefill_compute.disks') IS NOT NULL
          AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='prefill_compute'
            AND table_name='runs' AND column_name='cycle_start' AND is_nullable='NO')
          AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='prefill_compute'
            AND table_name='runs' AND column_name='cycle_end' AND is_nullable='NO')",
    )
    .fetch_one(db)
    .await?;
    if !ready {
        sqlx::raw_sql(include_str!("schema.sql"))
            .execute(db)
            .await?;
    }
    Ok(())
}
