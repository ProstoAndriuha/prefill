use super::*;

pub(super) const CATALOG_URL: &str = "https://models.dev/api.json";

pub(super) const CACHE_TTL: Duration = Duration::from_secs(6 * 60 * 60);

pub(super) const RETRY_DELAY: Duration = Duration::from_secs(60);

pub(super) const MAX_BYTES: usize = 32 * 1024 * 1024;

#[derive(Deserialize)]
pub struct CatalogQuery {
    pub(super) provider: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct Provider {
    #[serde(default)]
    pub(super) models: HashMap<String, serde_json::Value>,
}

#[derive(Debug, Deserialize)]
pub(super) struct Model {
    pub(super) id: Option<String>,
    pub(super) name: Option<String>,
    #[serde(default)]
    pub(super) tool_call: bool,
    #[serde(default)]
    pub(super) reasoning: bool,
    pub(super) status: Option<String>,
    pub(super) modalities: Option<Modalities>,
    pub(super) limit: Option<Limits>,
    #[serde(default)]
    pub(super) reasoning_options: Vec<ReasoningOption>,
}

#[derive(Debug, Deserialize)]
pub(super) struct Modalities {
    #[serde(default)]
    pub(super) input: Vec<String>,
    #[serde(default)]
    pub(super) output: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct Limits {
    pub(super) context: Option<u64>,
    pub(super) output: Option<u64>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ReasoningOption {
    #[serde(rename = "type")]
    pub(super) kind: String,
    #[serde(default)]
    pub(super) values: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct CatalogModel {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) context: Option<u64>,
    pub(super) output: Option<u64>,
    pub(super) reasoning: bool,
    pub(super) reasoning_levels: Vec<String>,
}

#[derive(Serialize)]
pub struct CatalogResponse {
    pub(super) models: Vec<CatalogModel>,
}

pub(super) struct Cache {
    pub(super) providers: HashMap<String, Vec<CatalogModel>>,
    pub(super) refreshed: Option<Instant>,
    pub(super) last_attempt: Option<Instant>,
}
