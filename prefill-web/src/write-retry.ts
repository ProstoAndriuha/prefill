/**
 * Coordinates write retries across pending records after HTTP 429 rate limits.
 *
 * Instead of treating 429 as a permanent refusal or letting every dirty record fire
 * its own simultaneous timer, pending IDs wait behind one shared cooldown window
 * and drain sequentially once the server's Retry-After boundary passes.
 */

export const DEFAULT_RATE_LIMIT_MS = 10_000;

export function parseRetryAfterMs(headerValue: string | null | undefined, bodySecs?: unknown): number | undefined {
  if (typeof bodySecs === "number" && Number.isFinite(bodySecs) && bodySecs > 0) {
    return Math.ceil(bodySecs * 1000);
  }
  if (typeof headerValue === "string") {
    const trimmed = headerValue.trim();
    if (/^\d+$/.test(trimmed)) {
      const secs = Number(trimmed);
      if (Number.isFinite(secs) && secs > 0) return secs * 1000;
    }
    const at = Date.parse(trimmed);
    if (Number.isFinite(at)) {
      const delta = at - Date.now();
      if (delta > 0) return delta;
    }
  }
  return undefined;
}

export function isRateLimitError(e: unknown): e is { status: number; code: string; retryAfterMs?: number } {
  if (!e || typeof e !== "object") return false;
  const err = e as { status?: unknown; code?: unknown };
  return err.status === 429 || err.code === "rate_limited";
}

export type TimerHandle = ReturnType<typeof setTimeout>;

export interface WriteRetryClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

const defaultClock: WriteRetryClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (h) => globalThis.clearTimeout(h),
};

export class WriteRetryCoordinator {
  private readonly queue = new Set<string>();
  private blockedUntil = 0;
  private timer: TimerHandle | null = null;
  private draining = false;
  private readonly clock: WriteRetryClock;
  private readonly writeOne: (id: string) => Promise<void>;
  private readonly onWaitingChange?: (pending: number, retryAt: number) => void;

  constructor(opts: {
    writeOne: (id: string) => Promise<void>;
    onWaitingChange?: (pending: number, retryAt: number) => void;
    clock?: WriteRetryClock;
  }) {
    this.writeOne = opts.writeOne;
    this.onWaitingChange = opts.onWaitingChange;
    this.clock = opts.clock ?? defaultClock;
  }

  get pendingCount(): number {
    return this.queue.size;
  }

  get retryAt(): number {
    return this.blockedUntil;
  }

  /** True while the shared rate-limit cooldown has not yet elapsed. */
  isCoolingDown(): boolean {
    return this.clock.now() < this.blockedUntil;
  }

  /** Queue an id during cooldown without firing an immediate burst. */
  enqueueIfCoolingDown(id: string): boolean {
    if (!this.isCoolingDown()) return false;
    this.queue.add(id);
    this.armTimer();
    this.onWaitingChange?.(this.queue.size, this.blockedUntil);
    return true;
  }

  /** Record a 429 response for `id`, extend the shared cooldown, and arm one timer. */
  deferAfterRateLimit(id: string, retryAfterMs?: number): { pending: number; retryAt: number } {
    const waitMs =
      typeof retryAfterMs === "number" && Number.isFinite(retryAfterMs) && retryAfterMs > 0
        ? retryAfterMs
        : DEFAULT_RATE_LIMIT_MS;
    this.blockedUntil = Math.max(this.blockedUntil, this.clock.now() + waitMs);
    this.queue.add(id);
    this.armTimer();
    this.onWaitingChange?.(this.queue.size, this.blockedUntil);
    return { pending: this.queue.size, retryAt: this.blockedUntil };
  }

  /** Remove an id that succeeded, was deleted, or failed with a permanent error. */
  drop(id: string): void {
    this.queue.delete(id);
  }

  /** Cancel any pending timer and clear queued IDs (e.g., on unmount). */
  clear(): void {
    if (this.timer !== null) {
      this.clock.clearTimeout(this.timer);
      this.timer = null;
    }
    this.queue.clear();
    this.blockedUntil = 0;
  }

  private armTimer(): void {
    if (this.timer !== null) return;
    const delay = Math.max(0, this.blockedUntil - this.clock.now());
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      // Another response may have extended the cooldown while this timer was armed.
      if (this.isCoolingDown()) this.armTimer();
      else void this.drain();
    }, delay);
  }

  /** Drain queued IDs one by one so we do not trigger a second simultaneous burst. */
  async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.queue.size > 0 && !this.isCoolingDown()) {
        const nextId = this.queue.values().next().value as string;
        this.queue.delete(nextId);
        await this.writeOne(nextId);
        if (this.isCoolingDown()) {
          this.armTimer();
          break;
        }
      }
    } finally {
      this.draining = false;
    }
  }
}
