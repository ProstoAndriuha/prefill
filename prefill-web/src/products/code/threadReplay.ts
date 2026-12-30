import type { StreamEvent, ThreadEventPage } from "./api";

export interface ReplaySnapshot {
  events: StreamEvent[];
  lastSeq: number;
  size: number;
  hasMore: boolean;
  nextBeforeSeq: number | null;
  liveText: string;
  approval: { id: string; name: string; risk: string; preview: string } | null;
}

// Share only in-flight first-page requests. A selection can join a low
// priority prefetch without cancelling and restarting the HTTP request.
export class LatestHistoryRequests<T> {
  private pending = new Map<string, Promise<T>>();

  get(id: string, load: () => Promise<T>): Promise<T> {
    const existing = this.pending.get(id);
    if (existing) return existing;
    const request = load();
    this.pending.set(id, request);
    const remove = () => { if (this.pending.get(id) === request) this.pending.delete(id); };
    void request.then(remove, remove);
    return request;
  }
}

// Memory-only, scoped to the signed-in account. Bound both entry count and
// serialized size so large tool outputs cannot retain unbounded history.
export class ThreadReplayCache {
  private entries = new Map<string, { snapshot: ReplaySnapshot; size: number }>();
  private size = 0;
  private maxEntries: number;
  private maxCharacters: number;

  constructor(maxEntries = 6, maxCharacters = 12_000_000) {
    this.maxEntries = maxEntries;
    this.maxCharacters = maxCharacters;
  }

  get(key: string): ReplaySnapshot | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.snapshot;
  }

  set(key: string, snapshot: ReplaySnapshot) {
    const previous = this.entries.get(key);
    if (previous) {
      this.size -= previous.size;
      this.entries.delete(key);
    }
    const size = snapshot.size;
    if (size > this.maxCharacters || this.maxEntries < 1) return;
    this.entries.set(key, { snapshot, size });
    this.size += size;
    while (this.entries.size > this.maxEntries || this.size > this.maxCharacters) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.size -= this.entries.get(oldest)!.size;
      this.entries.delete(oldest);
    }
  }
}

export function isStreamEvent(value: unknown): value is StreamEvent {
  if (!value || typeof value !== "object") return false;
  const event = value as Partial<StreamEvent>;
  return typeof event.seq === "number" && typeof event.kind === "string" &&
    !!event.payload && typeof event.payload === "object" && !Array.isArray(event.payload);
}

// Command acknowledgements can arrive ahead of the stream. Insert them in
// sequence order and discard their eventual duplicate from the stream.
export function mergeThreadEvents(existing: StreamEvent[], incoming: StreamEvent[]): StreamEvent[] {
  const result = existing.slice();
  const seen = new Set(existing.filter(event => event.seq > 0).map(event => event.seq));
  for (const event of incoming) {
    if (event.seq > 0 && seen.has(event.seq)) continue;
    if (event.seq > 0) seen.add(event.seq);
    const index = event.seq > 0 ? result.findIndex(item => item.seq > event.seq) : -1;
    if (index < 0) result.push(event);
    else result.splice(index, 0, event);
  }
  return result;
}

export function historySnapshot(page: ThreadEventPage): ReplaySnapshot {
  let liveText = "";
  let approval: ReplaySnapshot["approval"] = null;
  for (const event of page.events) {
    const p = event.payload;
    if (event.kind === "text_delta") liveText += String(p.text ?? "");
    if (event.kind === "done" || event.kind === "error" || (event.kind === "state_changed" && p.state === "idle")) {
      liveText = "";
      approval = null;
    }
    if (event.kind === "approval_required") {
      approval = { id: String(p.id ?? ""), name: String(p.name ?? ""), risk: String(p.risk ?? "write"), preview: String(p.preview ?? "") };
    }
  }
  return {
    events: page.events, lastSeq: page.last_seq, hasMore: page.has_more,
    nextBeforeSeq: page.next_before_seq, liveText, approval, size: JSON.stringify(page.events).length,
  };
}
