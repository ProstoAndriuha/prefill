use super::*;

pub(super) fn u64_or(val: &Value, key: &str, default: u64) -> u64 {
    val.get(key).and_then(Value::as_u64).unwrap_or(default)
}
