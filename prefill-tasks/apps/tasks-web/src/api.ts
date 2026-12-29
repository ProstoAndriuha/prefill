import { APP_ID, BASE } from "./base";
import { report, reportUser, routeOf } from "./report";
import type { Kdf, KeyBundle, PasswordChange, Recovered, RecoveryKeyChange } from "./crypto/client";

export type Me = {
  user: { id: string; email: string; email_verified: boolean; recovery_key_set: boolean };
  plan: { id: string; name: string; storage_limit_bytes: number; storage_used_bytes: number };
  kdf: Kdf;
  keys: { wrapped_account_key: string; public_key: string; wrapped_private_key: string };
};

/** Fired when the server says the session is no longer valid. */
export const SESSION_ENDED = "prefill:session-ended";

/** An error code from the API, e.g. `invalid_credentials`, `email_taken`, `rate_limited`. */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
  }
}

async function call<T>(path: string, body?: unknown, method?: "PUT" | "DELETE" | "PATCH"): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path.replace(/^\//, "")}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: { "x-prefill-app": APP_ID, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError("network", 0);
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  // Reports are tagged with the account's id (never the email) so one person's trouble can be followed.
  const who = (data as { user?: { id?: unknown } }).user?.id;
  if (res.ok && typeof who === "string") reportUser(who);
  if (!res.ok) {
    // Signed out from another device, or the session ran out: let the app go back to the login screen.
    if (res.status === 401 && data.error === "unauthorized" && path !== "/api/account/me") dispatchEvent(new Event(SESSION_ENDED));
    // A 5xx is ours to fix. The request id ties this report to the server's log line and its own report.
    if (res.status >= 500) void report("api", new ApiError(data.error ?? "server_error", res.status), { route: `${method ?? (body === undefined ? "GET" : "POST")} ${routeOf(path)}`, request_id: res.headers.get("x-request-id") ?? "", status: String(res.status) });
    throw new ApiError(data.error ?? "server_error", res.status);
  }
  return data;
}

/** One encrypted record as the server stores it. */
export type RemoteRecord = { id: string; version: number; seq: number; deleted: boolean; ciphertext: string };
/** `storage_used_bytes` is the whole account's use across every prefill app, when the account service said. */
export type Written = { version: number; seq: number; storage_used_bytes: number | null };

export type PlanInfo = { id: string; name: string; paid: boolean; storage_limit_bytes: number; compute_hours_monthly: number; price_monthly_cents: number; price_yearly_cents: number };
export type Billing = {
  overage_enabled: boolean;
  enabled: boolean;
  plans: PlanInfo[];
  current: { compute_overage_active: boolean; compute_overage_cap_cents: number; plan_id: string; interval: "month" | "year" | null; status: string | null; renews_at: string | null; cancels: boolean; can_manage: boolean; files_deletion_at: string | null; subscribed: boolean; storage_used_bytes: number };
};

export type DeviceSession = { id: string; device: string; created_at: string; last_seen_at: string; current: boolean };

export type ServerReminder = { record_id: string; fire_at: number; snoozed_from?: number | null };

/** A browser that gets reminders. The server knows its push address and a name, nothing else. */
export type PushDevice = { id: string; endpoint: string; label: string; paused: boolean; created_at: number; last_sent_at: number | null };

export type TestPushResult = { sent: number; attempted: number; failed: number; expired: number };

export const api = {
  reminders: () => call<ServerReminder[]>("/api/reminders"),
  setReminder: (recordId: string, fireAt: number | null) => call<{ ok: true }>(`/api/reminders/${recordId}`, { fire_at: fireAt }, "PUT"),
  pushKey: () => call<{ public_key: string }>("/api/push/key"),
  subscribePush: (endpoint: string, label: string) => call<{ ok: true }>("/api/push/subscriptions", { endpoint, label }),
  pushDevices: () => call<PushDevice[]>("/api/push/subscriptions"),
  pausePushDevice: (id: string, paused: boolean) => call<{ ok: true }>(`/api/push/subscriptions/${id}`, { paused }, "PATCH"),
  removePushDevice: (id: string) => call<{ ok: true }>(`/api/push/subscriptions/${id}`, undefined, "DELETE"),
  testPush: () => call<TestPushResult>("/api/push/test", {}),
  unsubscribePush: (endpoint: string) => call<{ ok: true }>(`/api/push/subscriptions?endpoint=${encodeURIComponent(endpoint)}`, undefined, "DELETE"),
  /** The signed-in account, or null when there is no session. */
  async me(): Promise<Me | null> {
    try {
      return await call<Me>("/api/account/me");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return null;
      throw e;
    }
  },
  prelogin: (email: string) => call<Kdf>("/api/auth/prelogin", { email }),
  login: (email: string, authKey: string) => call<Me>("/api/auth/login", { email, auth_key: authKey }),
  signup: (email: string, authKey: string, kdf: Kdf, keys: KeyBundle) =>
    call<Me>("/api/auth/signup", { email, auth_key: authKey, kdf, keys }),
  logout: async () => {
    await import("../../../../prefill-notes/apps/notes-web/src/suite/books/offline").then(m=>m.forgetDownloads()).catch(()=>{});
    return call<{ ok: true }>("/api/auth/logout", {}).finally(() => reportUser(null));
  },
  recoverStart: (email: string, recoveryAuthKey: string) =>
    call<{ recovery_wrapped_account_key: string }>("/api/auth/recover/start", { email, recovery_auth_key: recoveryAuthKey }),
  recoverFinish: (email: string, recoveryAuthKey: string, r: Recovered) =>
    call<Me>("/api/auth/recover/finish", {
      email,
      recovery_auth_key: recoveryAuthKey,
      auth_key: r.authKey,
      kdf: r.kdf,
      wrapped_account_key: r.wrapped_account_key,
      recovery_wrapped_account_key: r.recovery_wrapped_account_key,
      new_recovery_auth_key: r.new_recovery_auth_key,
    }),
  changePassword: (c: PasswordChange) =>
    call<{ ok: true }>("/api/account/password", {
      current_auth_key: c.currentAuthKey,
      auth_key: c.authKey,
      kdf: c.kdf,
      wrapped_account_key: c.wrapped_account_key,
    }),
  rotateRecoveryKey: (c: RecoveryKeyChange) =>
    call<{ ok: true }>("/api/account/recovery-key", {
      current_auth_key: c.currentAuthKey,
      recovery_wrapped_account_key: c.recovery_wrapped_account_key,
      recovery_auth_key: c.recovery_auth_key,
    }),
  listRecords: (since: number) => call<{ records: RemoteRecord[]; next: number; more: boolean }>(`/api/records?since=${since}&limit=200`),
  putRecord: (id: string, baseVersion: number, ciphertext: string, category = "record") =>
    call<Written>(`/api/records/${id}`, { base_version: baseVersion, ciphertext, category }, "PUT"),
  deleteRecord: (id: string, baseVersion: number) => call<Written>(`/api/records/${id}?base_version=${baseVersion}`, {}, "DELETE"),
  sessions: () => call<DeviceSession[]>("/api/account/sessions"),
  revokeSession: (id: string) => call<{ ok: true }>(`/api/account/sessions/${id}`, {}, "DELETE"),
  revokeOtherSessions: () => call<{ ok: true }>("/api/account/sessions/revoke-others", {}),
  changeEmail: (currentAuthKey: string, newEmail: string) => call<{ ok: true }>("/api/account/email", { current_auth_key: currentAuthKey, new_email: newEmail }),
  confirmEmailChange: (token: string) => call<{ ok: true }>("/api/auth/confirm-email-change", { token }),
  billing: () => call<Billing>("/api/billing"),
  /** One plan covers every prefill app, so only the billing period is chosen. */
  checkout: (plan_id: string, interval: "month" | "year") => call<{ url: string }>("/api/billing/checkout", { plan_id, interval }),
  changePlan: (plan_id: string, interval: "month" | "year") => call<{ ok: true }>("/api/billing/change", { plan_id, interval }),
  cancelPlan: () => call<{ ok: true }>("/api/billing/cancel", {}),
  resumePlan: () => call<{ ok: true }>("/api/billing/resume", {}),
  computeOverage: (cap_cents: number) => call<{ url: string | null }>("/api/billing/overage", { cap_cents }),
  billingPortal: () => call<{ url: string }>("/api/billing/portal", {}),
  blobsInfo: () => call<{ enabled: boolean; max_bytes: number }>("/api/blobs"),
  reserveBlob: (id: string, size: number) => call<{ url: string }>("/api/blobs", { id, size }),
  commitBlob: (id: string) => call<{ ok: true }>(`/api/blobs/${id}/commit`, {}),
  blobUrl: (id: string) => call<{ url: string }>(`/api/blobs/${id}`),
  deleteBlob: (id: string) => call<{ ok: true }>(`/api/blobs/${id}`, {}, "DELETE"),
  deleteAccount: (currentAuthKey: string) => call<{ ok: true }>("/api/account/delete", { current_auth_key: currentAuthKey }),
  verifyEmail: (token: string) => call<{ ok: true }>("/api/auth/verify-email", { token }),
  resendVerification: () => call<{ ok: true }>("/api/auth/resend-verification", {}),
};

const MESSAGES: Record<string, string> = {
  invalid_credentials: "Wrong email or password.",
  invalid_email: "That email doesn't look right.",
  email_taken: "There's already an account with that email. Sign in instead.",
  rate_limited: "Too many tries. Wait a few minutes and try again.",
  invalid_token: "This link has expired or was already used.",
  storage_full: "You're out of storage. Delete something, or upgrade for more room.",
  email_unverified: "Verify your email address first.",
  version_conflict: "This changed somewhere else.",
  invalid_recovery: "That email and recovery key don't match.",
  unauthorized: "You need to sign in first.",
  same_email: "That is already your email address.",
  billing_unavailable: "Paid plans aren't open yet.",
  billing_error: "The payment service didn't answer. Try again in a moment.",
  already_subscribed: "You already have a plan. Use Change plan below.",
  no_subscription: "There's no billing account to manage yet.",
  storage_unavailable: "File storage isn't set up on this server.",
  storage_error: "File storage didn't answer. Try again in a moment.",
  upload_incomplete: "The upload didn't finish. Try again.",
  invalid_blob: "That file can't be stored.",
  network: "Couldn't reach the server. Check your connection.",
  accounts_unavailable: "Your prefill account didn't answer. Try again in a moment.",
};

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return MESSAGES[e.code] ?? "Something went wrong. Try again.";
  return "Something went wrong. Try again.";
}
