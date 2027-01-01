pub use prefill_backend::observe::{identify, request, route_of};

pub fn init(config: &prefill_service_config::Config, service: &str) -> Option<sentry::ClientInitGuard> {
    prefill_backend::observe::init(config, service, env!("CARGO_PKG_VERSION"))
}
