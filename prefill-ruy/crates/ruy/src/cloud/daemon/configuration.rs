use super::*;

pub(super) const HEARTBEAT_SECS: u64 = 25;

#[derive(Debug, Clone)]
pub struct DaemonOptions {
    pub connect_url: String,
    pub runner_token: String,
    pub thread_id: String,
    pub workspace: PathBuf,
}

impl DaemonOptions {
    pub fn from_args(args: &CliArgs) -> Result<Self, RuyError> {
        let connect_url = args
            .connect_url
            .clone()
            .or_else(|| std::env::var("RUY_CONNECT_URL").ok())
            .filter(|v| !v.trim().is_empty())
            .ok_or_else(|| {
                RuyError::InvalidArg("daemon requires --connect <WS_URL> or RUY_CONNECT_URL".into())
            })?;
        let runner_token = args
            .runner_token
            .clone()
            .or_else(|| std::env::var("RUY_RUNNER_TOKEN").ok())
            .unwrap_or_default();
        let thread_id = args
            .thread_id
            .clone()
            .or_else(|| std::env::var("RUY_THREAD_ID").ok())
            .filter(|v| !v.trim().is_empty())
            .ok_or_else(|| {
                RuyError::InvalidArg("daemon requires --thread-id <ID> or RUY_THREAD_ID".into())
            })?;
        let workspace = match args
            .workspace
            .clone()
            .or_else(|| std::env::var("RUY_WORKSPACE").ok())
        {
            Some(dir) => PathBuf::from(dir),
            None => std::env::current_dir()
                .map_err(|e| RuyError::Config(format!("failed to read cwd: {e}")))?,
        };
        Ok(Self {
            connect_url,
            runner_token,
            thread_id,
            workspace,
        })
    }
}

pub async fn run(args: &CliArgs) -> Result<u8, RuyError> {
    let opts = DaemonOptions::from_args(args)?;
    let config = match Config::load(args) {
        Ok(cfg) => Some(cfg),
        Err(RuyError::MissingApiKey { .. }) => None,
        Err(err) => return Err(err),
    };
    run_session(args, config, opts).await?;
    Ok(0)
}

pub async fn run_session(
    args: &CliArgs,
    config: Option<Config>,
    opts: DaemonOptions,
) -> Result<(), RuyError> {
    let stream = connect_ws(&opts.connect_url, &opts.runner_token).await?;
    run_session_with_stream(args, config, opts, stream).await
}
