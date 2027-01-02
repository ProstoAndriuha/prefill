pub use prefill_backend::observe::{identify, request};

pub fn init() -> Option<sentry::ClientInitGuard> {
    prefill_backend::observe::init(&prefill_service_config::Config::from_env(), "drive", env!("CARGO_PKG_VERSION"))
}
