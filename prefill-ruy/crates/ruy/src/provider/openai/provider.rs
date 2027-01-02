use super::*;

/// OpenAI-compatible `/chat/completions` streaming provider.
#[derive(Debug, Clone)]
pub struct OpenAiCompatProvider {
    pub(super) client: reqwest::Client,
    pub(super) base_url: String,
    pub(super) model: String,
    pub(super) api_key: SecretString,
    pub(super) session_id: String,
}

impl OpenAiCompatProvider {
    pub fn new(
        client: reqwest::Client,
        base_url: String,
        model: String,
        api_key: SecretString,
    ) -> Self {
        Self {
            client,
            base_url,
            model,
            api_key,
            session_id: generate_session_id(),
        }
    }

    pub async fn stream_chat(
        &self,
        req: &ChatRequest,
        tx: &mpsc::Sender<StreamEvent>,
    ) -> Result<ChatResponse, RuyError> {
        let url = format!("{}/chat/completions", sanitize_base_url(&self.base_url));
        let body = build_request_body(&self.model, req);
        let is_opencode = is_opencode_url(&self.base_url);
        let mut resp = send_with_retry(|| {
            let builder = self
                .client
                .post(&url)
                .bearer_auth(self.api_key.expose())
                .header("content-type", "application/json");
            let builder = if is_opencode {
                builder.header("x-opencode-session", &self.session_id)
            } else {
                builder
            };
            builder.json(&body)
        })
        .await?;

        let mut parser = SseParser::new();
        let mut decoder = OpenAiStreamDecoder::new();
        while let Some(chunk) = resp
            .chunk()
            .await
            .map_err(|err| RuyError::Provider(format!("stream read error: {err}")))?
        {
            for ev in parser.push(&chunk) {
                emit_events(tx, decoder.push_event(&ev)?).await?;
            }
        }
        if let Some(ev) = parser.finish() {
            emit_events(tx, decoder.push_event(&ev)?).await?;
        }
        decoder.finish()
    }
}

pub(super) fn generate_session_id() -> String {
    static NEXT_ID: AtomicU64 = AtomicU64::new(1);
    let unix_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let pid = std::process::id();
    let counter = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    format!("ruy-{unix_ms}-{pid}-{counter}")
}

pub(super) fn is_opencode_url(base_url: &str) -> bool {
    base_url.to_ascii_lowercase().contains("opencode.ai")
}
