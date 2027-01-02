import { workedFor } from "./toolActivity";
import { type StreamEvent, type ThreadRow } from "./api";
import { reviewPrefix, reviewSummary, parseFindings, validReview, verificationPrefix, verificationResults } from "./findings";
import { turnEdits, type TurnChange } from "./diffStats";
import "./code.css";

export function friendlyError(raw: string): string {
  if (raw.includes("compute_quota_exhausted")) return "Your monthly cloud compute allowance is exhausted. Review your plan.";
  if (raw.includes("compute_disk_limit")) return "All cloud workspace slots are in use. Resume an existing workspace or free a slot.";
  if (raw.includes("compute_concurrency_limit")) return "Your cloud concurrency limit is reached. Wait for another machine to sleep.";
  if (raw.includes("compute_size_unavailable")) return "This machine size is unavailable on your current plan.";
  if (raw.includes("compute_already_running")) return "This cloud machine is already starting or running. Try reconnecting shortly.";
  if (raw.includes("thread_settings_unavailable")) return "Wait for this response to finish before changing models.";
  if (raw.includes("runner_offline")) {
    return "The cloud workspace is offline. Try sending again.";
  }
  if (raw.includes("sandbox_create_failed") || raw.includes("sandbox_start_failed") || raw.includes("sandbox_exec_failed")) {
    return "Could not start the cloud sandbox. Your draft is preserved. Try sending again.";
  }
  if (raw.includes("provider_key_not_configured")) {
    return "No API key saved for this provider. Add one in Settings & keys.";
  }
  if (raw.includes("502")) {
    return "The cloud sandbox service is temporarily unavailable. Try sending again.";
  }
  return raw;
}

export const THEME_KEY = "prefill-theme";

export const THEME_OPTIONS = ["auto", "paper", "sepia", "latte", "dark", "nord", "terminal"] as const;

export type ThemePref = (typeof THEME_OPTIONS)[number];

export function applyTheme(pref: ThemePref) {
  const resolved =
    pref === "auto"
      ? window.matchMedia?.("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "paper"
      : pref;
  if (resolved === "paper") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", resolved);
}

export function readStoredTheme(): ThemePref {
  try {
    const raw = localStorage.getItem(THEME_KEY) as ThemePref | null;
    return raw && THEME_OPTIONS.includes(raw) ? raw : "auto";
  } catch {
    return "auto";
  }
}

export interface PendingApproval {
  id: string;
  name: string;
  risk: string;
  preview: string;
}

export interface TimelineItem {
  id: string;
  kind: "assistant" | "tool" | "status" | "user";
  title?: string;
  body: string;
  status?: "running" | "ok" | "error";
  changes?: TurnChange[];
  patches?: string[];
  stats?: string;
  elapsed?: string;
  progress?: string;
}

export function requestLabel(body: string) {
  if (body.startsWith(reviewPrefix)) return "Review changes";
  if (body.startsWith(verificationPrefix)) return "Verify fixes";
  if (body.startsWith("Fix the following review findings.")) return "Fix findings";
  if (body.startsWith("Run pre-merge checks for workspace snapshot ")) return "Run pre-merge checks";
}

export function verificationText(request: TimelineItem, reply: TimelineItem) {
  const results = verificationResults([request, reply]);
  return results.length ? results.map(r => "**" + (r.passed ? "Verified" : "Still open") + "** · " + r.evidence).join("\n\n") : reply.body;
}

export function reviewText(body: string) {
  if (!validReview(body)) return body;
  const issues = parseFindings(body);
  return [reviewSummary(body), issues.length ? issues.map(issue =>
    "- **" + issue.severity + "** · \`" + issue.path + ":" + issue.line + "\` — " + (issue.title || issue.body)).join("\n") : "No findings."].filter(Boolean).join("\n\n");
}

export const EMPTY_PROMPTS: SessionPrompt[] = [];

export interface SessionPrompt {
  text: string;
  afterEvent: number;
  requestId: string;
}

export const completedTurnChanges = new WeakMap<StreamEvent, { changes: TurnChange[]; patches?: string[] }>();

export function newestThreadFirst(a: ThreadRow, b: ThreadRow): number {
  const normalize = (date: string) => date.replace(/(?:\.(\d+))?Z$/, (_, fraction: string | undefined) => `.${(fraction ?? "").padEnd(9, "0")}Z`);
  return Date.parse(b.updated_at) - Date.parse(a.updated_at)
    || normalize(b.updated_at).localeCompare(normalize(a.updated_at))
    || b.id.localeCompare(a.id);
}

export function buildTimeline(events: StreamEvent[], prompts: SessionPrompt[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  const toolIndex = new Map<string, number>();
  const completedEvents = new Map<string, StreamEvent>();
  const persistedIds = new Set(events.filter((event) => event.kind === "user_prompt").map((event) => String(event.payload.request_id ?? "")));
  const pendingPrompts = prompts.filter((prompt) => !persistedIds.has(prompt.requestId));
  const promptsAt = new Map<number, SessionPrompt[]>();
  for (const prompt of pendingPrompts) {
    const at = promptsAt.get(prompt.afterEvent) ?? [];
    at.push(prompt);
    promptsAt.set(prompt.afterEvent, at);
  }

  for (let i = 0; i < events.length; i++) {
    promptsAt.get(i)?.forEach((prompt) => {
      items.push({ id: `user-${prompt.requestId}`, kind: "user", body: prompt.text });
    });
    const ev = events[i];
    const p = ev.payload;
    if (ev.kind === "user_prompt") {
      items.push({ id: `user-${String(p.request_id ?? ev.seq)}`, kind: "user", body: String(p.text ?? "") });
    } else if (ev.kind === "tool_start") {
      const id = String(p.id ?? i);
      toolIndex.set(id, items.length);
      items.push({ id: `tool-${id}`, kind: "tool", title: String(p.name ?? "tool"), progress: typeof p.progress === "string" ? p.progress : undefined, body: "", status: "running" });
    } else if (ev.kind === "tool_output_delta") {
      const idx = toolIndex.get(String(p.id ?? ""));
      if (idx !== undefined) items[idx].body += String(p.chunk ?? "");
    } else if (ev.kind === "tool_finished") {
      const id = String(p.tool_use_id ?? "");
      const idx = toolIndex.get(id);
      const isErr = Boolean(p.is_error);
      const content = String(p.content ?? "");
      if (idx !== undefined) {
        items[idx].status = isErr ? "error" : "ok";
        if (content) items[idx].body = content;
      } else {
        items.push({ id: `tool-fin-${i}`, kind: "tool", title: "Tool output", body: content, status: isErr ? "error" : "ok" });
      }
    } else if (ev.kind === "done") {
      const summary = p.summary as { final_text?: string; metrics?: {
        total_usage?: { input: number; output: number; cache_read?: number; cache_write?: number };
        duration_ms?: number;
      } } | undefined;
      const usage = summary?.metrics?.total_usage;
      const duration = summary?.metrics?.duration_ms;
      const stats = usage && Number.isFinite(usage.input) && Number.isFinite(usage.output)
        ? [
            usage.input.toLocaleString() + " tokens in", usage.output.toLocaleString() + " out",
            usage.cache_read && usage.cache_read.toLocaleString() + " cache read",
            usage.cache_write && usage.cache_write.toLocaleString() + " cache write",
          ].filter(Boolean).join(" · ")
        : undefined;
      if (summary?.final_text) {
        const id = `done-${i}`;
        completedEvents.set(id, ev);
        items.push({ id, kind: "assistant", body: summary.final_text, stats, elapsed: workedFor(duration) });
      }
    } else if (ev.kind === "error") {
      items.push({ id: `err-${i}`, kind: "status", title: "Error", body: String(p.message ?? "Unknown error") });
    } else if (ev.kind === "rewound") {
      items.push({
        id: `rw-${i}`,
        kind: "status",
        title: "Rewound",
        body: `Restored ${String(p.files_restored ?? 0)} file(s), removed ${String(p.files_removed ?? 0)} file(s).`,
      });
    }
  }
  pendingPrompts.forEach((prompt) => {
    if (prompt.afterEvent >= events.length) items.push({ id: `user-${prompt.requestId}`, kind: "user", body: prompt.text });
  });
  let tools: TimelineItem[] = [];
  for (const item of items) {
    if (item.kind === "tool") tools.push(item);
    else {
      if (item.kind === "assistant") {
        const event = completedEvents.get(item.id);
        let result = event && completedTurnChanges.get(event);
        if (!result) {
          result = turnEdits(tools);
          if (event) completedTurnChanges.set(event, result);
        }
        item.changes = result.changes;
        item.patches = result.patches;
      }
      tools = [];
    }
  }
  return items;
}
