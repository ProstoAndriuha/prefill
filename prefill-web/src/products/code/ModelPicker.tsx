import { useEffect, useState } from "react";
import type { ProviderRow } from "./api";

export const MODEL_PROVIDERS = [
  { id: "opencode", label: "OpenCode Zen", defaultModel: "claude-sonnet-4-5", needsUrl: false },
  { id: "opencode-go", label: "OpenCode Go", defaultModel: "deepseek-v4.1-flash", needsUrl: false },
  { id: "openrouter", label: "OpenRouter", defaultModel: "anthropic/claude-sonnet-4.5", needsUrl: false },
  { id: "vercel", label: "Vercel AI Gateway", defaultModel: "anthropic/claude-sonnet-4.5", needsUrl: false },
  { id: "cloudflare", label: "Cloudflare AI Gateway", defaultModel: "openai/gpt-4.1", needsUrl: true },
  { id: "anthropic", label: "Anthropic", defaultModel: "claude-sonnet-4-5", needsUrl: false },
  { id: "openai", label: "OpenAI", defaultModel: "gpt-4.1", needsUrl: false },
  { id: "gemini", label: "Google Gemini", defaultModel: "gemini-2.5-pro", needsUrl: false },
  { id: "deepseek", label: "DeepSeek", defaultModel: "deepseek-chat", needsUrl: false },
  { id: "mistral", label: "Mistral", defaultModel: "mistral-large-latest", needsUrl: false },
  { id: "xai", label: "xAI", defaultModel: "grok-3", needsUrl: false },
  { id: "custom", label: "Custom OpenAI-Compatible", defaultModel: "gpt-4.1", needsUrl: true },
] as const;

export function defaultModelForProvider(provider: string): string {
  return MODEL_PROVIDERS.find((p) => p.id === provider)?.defaultModel ?? "deepseek-v4.1-flash";
}

interface CatalogModel {
  id: string;
  name: string;
  context: number | null;
  output: number | null;
  reasoning: boolean;
  reasoning_levels: string[];
}

const catalogRequests = new Map<string, { promise: Promise<CatalogModel[]>; expires: number }>();
const CATALOG_TTL_MS = 5 * 60 * 1000;

function loadCatalog(provider: string): Promise<CatalogModel[]> {
  const cached = catalogRequests.get(provider);
  if (cached && cached.expires > Date.now()) return cached.promise;
  const request = fetch(`/code/api/catalog/models?provider=${encodeURIComponent(provider)}`, { credentials: "omit" })
    .then(async (response) => {
      if (!response.ok) throw new Error("Catalog unavailable");
      const data = await response.json() as { models: CatalogModel[] };
      return Array.isArray(data.models) ? data.models : [];
    })
    .catch(() => {
      catalogRequests.delete(provider);
      return [];
    });
  catalogRequests.set(provider, { promise: request, expires: Date.now() + CATALOG_TTL_MS });
  return request;
}

export interface ModelSelection {
  provider: string;
  model: string;
  effort: string;
}

export function ModelPicker({
  value, onChange, providers, savedOnly = false, cloud = true,
}: {
  value: ModelSelection;
  onChange: (value: ModelSelection) => void;
  providers: ProviderRow[];
  savedOnly?: boolean;
  cloud?: boolean;
}) {
  const [models, setModels] = useState<CatalogModel[]>([]);
  const [loading, setLoading] = useState(false);
  const [manual, setManual] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setModels([]);
    setManual(false);
    if (value.provider === "custom") {
      setLoading(false);
      return;
    }
    setLoading(true);
    void loadCatalog(value.provider).then((list) => {
      if (!cancelled) { setModels(list); setLoading(false); }
    });
    return () => { cancelled = true; };
  }, [value.provider]);

  const selected = models.find((model) => model.id === value.model);
  const levels = (selected?.reasoning_levels ?? []).filter((level) => cloud || ["low", "medium", "high"].includes(level));
  const savedIds = providers.filter((p) => p.provider !== "github").map((p) => p.provider);
  const choices = savedOnly && savedIds.length
    ? MODEL_PROVIDERS.filter((p) => savedIds.includes(p.id))
    : MODEL_PROVIDERS;
  const useManual = manual || (!loading && models.length === 0);
  const hasCurrent = models.some((m) => m.id === value.model);

  function changeProvider(provider: string) {
    const savedDefault = providers.find((p) => p.provider === provider)?.default_model;
    onChange({ provider, model: savedDefault || defaultModelForProvider(provider), effort: "off" });
  }

  return (
    <div className="code-model-picker">
      <label className="code-model-provider">
        <span>Model provider</span>
        <select className="code-select" value={value.provider} onChange={(e) => changeProvider(e.target.value)}>
          {!choices.some((p) => p.id === value.provider) && <option value={value.provider}>{value.provider}</option>}
          {choices.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
      </label>
      <label className="code-model-name">
        <span>Model</span>
        {useManual ? (
          <input className="code-input" value={value.model} placeholder="Enter model ID"
            onChange={(e) => onChange({ ...value, model: e.target.value, effort: "off" })} />
        ) : (
          <select className="code-select" title={value.model} value={value.model} disabled={loading}
            onChange={(e) => {
              if (e.target.value === "__manual__") { setManual(true); return; }
              onChange({ ...value, model: e.target.value, effort: "off" });
            }}>
            {!hasCurrent && <option value={value.model}>{loading ? "Loading models…" : value.model || "Select model"}</option>}
            {models.map((m) => <option key={m.id} value={m.id}>{m.name && m.name !== m.id ? `${m.name} · ${m.id}` : m.id}</option>)}
            <option value="__manual__">Enter a model ID…</option>
          </select>
        )}
      </label>
      {manual && models.length > 0 && (
        <button type="button" className="code-model-switch" onClick={() => setManual(false)}>Choose from catalog</button>
      )}
      {levels.length > 0 && (
        <label className="code-model-effort">
          <span>Reasoning effort</span>
          <select className="code-select" value={levels.includes(value.effort) ? value.effort : "off"}
            onChange={(e) => onChange({ ...value, effort: e.target.value })}>
            <option value="off">Provider default</option>
            {levels.map((level) => <option key={level} value={level}>{level[0].toUpperCase() + level.slice(1)}</option>)}
          </select>
        </label>
      )}
      {!loading && !models.length && value.provider !== "custom" && (
        <small>Catalog unavailable. Enter a model ID manually.</small>
      )}
    </div>
  );
}
