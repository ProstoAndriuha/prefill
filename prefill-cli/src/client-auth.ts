import { Vault, type Kdf, type KeyBundle } from "../../prefill-notes/apps/notes-web/src/crypto/vault.ts";
import { CliError } from "./args.ts";
import { normalizeBaseUrl, saveStoredSession, type StoredSession } from "./config.ts";
import { type Source, type Me, type DeviceSession, extractSessionCookie } from "./client-types.ts";

export class PrefillAuthClient {
  readonly baseUrl: string;
  readonly vault: Vault;
  #sessionCookie: string;
  protected cachedMe: Me | null = null;

  constructor(baseUrl: string, sessionCookie = "", vault = new Vault()) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.#sessionCookie = sessionCookie;
    this.vault = vault;
  }

  get sessionCookie(): string {
    return this.#sessionCookie;
  }
  async request<T>(
    source: Source,
    path: string,
    opts?: { method?: string; body?: unknown; allowStatus?: number[] },
  ): Promise<{ data: T; headers: Headers; status: number }> {
    const cleanPath = path.replace(/^\/+/, "");
    const url = `${this.baseUrl}/${source}/api/${cleanPath}`;
    const method = opts?.method ?? (opts?.body === undefined ? "GET" : "POST");
    const headers: Record<string, string> = {
      "x-prefill-app": source,
      accept: "application/json",
    };
    if (this.#sessionCookie) {
      headers.cookie = `prefill_session=${this.#sessionCookie}`;
    }
    if (opts?.body !== undefined) {
      headers["content-type"] = "application/json";
    }

    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers,
        body: opts?.body === undefined ? undefined : JSON.stringify(opts.body),
      });
    } catch (err) {
      throw new CliError("network", `Failed to connect to ${url}: ${err instanceof Error ? err.message : String(err)}`, { status: 0 });
    }

    const updatedCookie = extractSessionCookie(res.headers);
    if (updatedCookie) this.#sessionCookie = updatedCookie;

    const text = await res.text();
    let parsed: unknown = {};
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { raw: text };
      }
    }

    if (!res.ok && !opts?.allowStatus?.includes(res.status)) {
      const errCode = (parsed as { error?: string })?.error ?? `http_${res.status}`;
      throw new CliError(errCode, `API error (${res.status} ${errCode}) on ${method} /${source}/api/${cleanPath}`, {
        status: res.status,
      });
    }

    return { data: parsed as T, headers: res.headers, status: res.status };
  }

  // ── Accounts & Auth ───────────────────────────────────────────────────

  async me(): Promise<Me | null> {
    if (this.cachedMe) return this.cachedMe;
    const { data, status } = await this.request<Me>("drive", "account/me", { allowStatus: [401] });
    if (status === 401) return null;
    this.cachedMe = data;
    return data;
  }

  async login(email: string, password: string, opts?: { persist?: boolean }): Promise<{ me: Me; sessionPath?: string }> {
    const { data: kdf } = await this.request<Kdf>("drive", "auth/prelogin", { body: { email } });
    const authKey = await this.vault.deriveLogin(password, kdf);
    const { data: me } = await this.request<Me>("drive", "auth/login", { body: { email, auth_key: authKey } });
    if (!this.#sessionCookie) {
      throw new CliError("missing_session_cookie", "Login succeeded but server did not return a prefill_session cookie.");
    }
    const unlocked = await this.vault.unlock(me.keys.wrapped_account_key);
    if (!unlocked) {
      throw new CliError("vault_unlock_failed", "Failed to unwrap account key with provided password.");
    }
    this.cachedMe = me;
    let sessionPath: string | undefined;
    if (opts?.persist !== false) {
      const accountKey = await this.vault.handOver();
      if (!accountKey) throw new CliError("vault_locked", "Vault unexpectedly locked after unlock.");
      const session: StoredSession = {
        baseUrl: this.baseUrl,
        email: me.user.email,
        userId: me.user.id,
        sessionCookie: this.#sessionCookie,
        accountKey,
        savedAt: new Date().toISOString(),
      };
      sessionPath = await saveStoredSession(session);
    }
    return { me, sessionPath };
  }

  async signup(
    email: string,
    password: string,
    opts?: { persist?: boolean },
  ): Promise<{ me: Me; recoveryKey: string; sessionPath?: string }> {
    const acct = await this.vault.createAccount(password);
    const { data: me } = await this.request<Me>("drive", "auth/signup", {
      body: { email, auth_key: acct.authKey, kdf: acct.kdf, keys: acct.keys as KeyBundle },
    });
    if (!this.#sessionCookie) {
      throw new CliError("missing_session_cookie", "Signup succeeded but server did not return a prefill_session cookie.");
    }
    this.cachedMe = me;
    let sessionPath: string | undefined;
    if (opts?.persist !== false) {
      const accountKey = await this.vault.handOver();
      if (!accountKey) throw new CliError("vault_locked", "Vault unexpectedly locked after signup.");
      sessionPath = await saveStoredSession({
        baseUrl: this.baseUrl,
        email: me.user.email,
        userId: me.user.id,
        sessionCookie: this.#sessionCookie,
        accountKey,
        savedAt: new Date().toISOString(),
      });
    }
    return { me, recoveryKey: acct.recoveryKey, sessionPath };
  }

  async logout(): Promise<void> {
    if (this.#sessionCookie) {
      await this.request("drive", "auth/logout", { body: {}, allowStatus: [401] });
    }
    this.#sessionCookie = "";
    this.cachedMe = null;
    this.vault.lock();
  }

  async sessions(): Promise<DeviceSession[]> {
    const { data } = await this.request<DeviceSession[]>("drive", "account/sessions");
    return data;
  }
}
