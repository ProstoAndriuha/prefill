//! Monthly compute allowances follow the paid subscription's original UTC anniversary.
use chrono::{DateTime, Datelike, NaiveDate, Utc};

fn anniversary(anchor: DateTime<Utc>, month_index: i32) -> DateTime<Utc> {
    let year = month_index.div_euclid(12);
    let month = month_index.rem_euclid(12) as u32 + 1;
    let day = (1..=anchor.day()).rev()
        .find(|d| NaiveDate::from_ymd_opt(year, month, *d).is_some())
        .expect("every month has a first day");
    NaiveDate::from_ymd_opt(year, month, day).unwrap()
        .and_time(anchor.time()).and_utc()
}

pub fn bounds(paid: bool, anchor: Option<DateTime<Utc>>, now: DateTime<Utc>) -> (DateTime<Utc>, DateTime<Utc>) {
    let anchor = if paid { anchor } else { None };
    let Some(anchor) = anchor else {
        let start = now.date_naive().with_day(1).unwrap().and_hms_opt(0, 0, 0).unwrap().and_utc();
        let next = start.year() * 12 + start.month0() as i32 + 1;
        return (start, anniversary(start, next));
    };
    let mut index = now.year() * 12 + now.month0() as i32;
    if anniversary(anchor, index) > now { index -= 1; }
    (anniversary(anchor, index), anniversary(anchor, index + 1))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn date(s: &str) -> DateTime<Utc> { s.parse().unwrap() }
    #[test]
    fn annual_subscriptions_have_monthly_anniversaries_without_drift() {
        let anchor = Some(date("2026-01-31T15:30:00Z"));
        assert_eq!(bounds(true, anchor, date("2026-03-01T00:00:00Z")),
            (date("2026-02-28T15:30:00Z"), date("2026-03-31T15:30:00Z")));
        assert_eq!(bounds(true, anchor, date("2026-03-31T15:30:00Z")),
            (date("2026-03-31T15:30:00Z"), date("2026-04-30T15:30:00Z")));
        assert_eq!(bounds(false, anchor, date("2026-03-01T00:00:00Z")),
            (date("2026-03-01T00:00:00Z"), date("2026-04-01T00:00:00Z")));
    }
}
