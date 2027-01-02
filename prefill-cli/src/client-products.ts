import { CliError } from "./args.ts";
import { DEFAULT_BASE_URL, loadStoredSession } from "./config.ts";
import { PrefillAuthClient } from "./client-auth.ts";
import { type Source, type RemoteRecord, type DecryptedRecord, type Written, type ReminderRow, type OwnerShare, MULTIPART_PART_BYTES } from "./client-types.ts";

export class PrefillClient extends PrefillAuthClient {
  /**
   * Authenticates using either stored session, env vars (PREFILL_SESSION + PREFILL_ACCOUNT_KEY),
   * or env email/password (PREFILL_EMAIL + PREFILL_PASSWORD).
   */
  static async fromEnvironment(urlOverride?: string): Promise<PrefillClient> {
    const stored = await loadStoredSession();
    if (stored) {
      const client = new PrefillClient(urlOverride ?? stored.baseUrl, stored.sessionCookie);
      const me = await client.me();
      if (!me) {
        throw new CliError("unauthorized", "Stored session has expired. Run `prefill auth login` again.", { status: 401 });
      }
      const ok = await client.vault.adoptAccountKey(stored.accountKey, me.keys.wrapped_private_key);
      if (!ok) {
        throw new CliError("vault_unlock_failed", "Stored account key does not match this account. Run `prefill auth login` again.");
      }
      client.cachedMe = me;
      return client;
    }

    const envEmail = process.env.PREFILL_EMAIL;
    const envPassword = process.env.PREFILL_PASSWORD;
    if (envEmail && envPassword) {
      const client = new PrefillClient(urlOverride ?? process.env.PREFILL_URL ?? DEFAULT_BASE_URL);
      await client.login(envEmail, envPassword, { persist: false });
      return client;
    }

    throw new CliError(
      "not_logged_in",
      "Not signed in. Run `prefill auth login` or set PREFILL_SESSION + PREFILL_ACCOUNT_KEY (or PREFILL_EMAIL + PREFILL_PASSWORD).",
      { status: 401 },
    );
  }
  // ── Encrypted Records ─────────────────────────────────────────────────

  async listRecords<T = Record<string, unknown>>(source: Source): Promise<DecryptedRecord<T>[]> {
    const out: DecryptedRecord<T>[] = [];
    let since = 0;
    for (;;) {
      const { data: page } = await this.request<{ records: RemoteRecord[]; next: number; more: boolean }>(
        source,
        `records?since=${since}&limit=200`,
      );
      const live = page.records.filter((r) => !r.deleted);
      if (live.length > 0) {
        const opened = await this.vault.openRecords(live);
        for (let i = 0; i < live.length; i++) {
          const raw = opened[i];
          if (raw && typeof raw === "object") {
            out.push({
              id: live[i].id,
              version: live[i].version,
              seq: live[i].seq,
              data: raw as T,
            });
          }
        }
      }
      since = page.next;
      if (!page.more) break;
    }
    return out;
  }

  async getRecord<T = Record<string, unknown>>(source: Source, id: string): Promise<DecryptedRecord<T> | null> {
    const { data, status } = await this.request<RemoteRecord>(source, `records/${encodeURIComponent(id)}`, {
      allowStatus: [404],
    });
    if (status === 404 || data.deleted) return null;
    const [opened] = await this.vault.openRecords([{ id: data.id, ciphertext: data.ciphertext }]);
    if (!opened || typeof opened !== "object") {
      throw new CliError("decrypt_failed", `Could not decrypt record ${source}/${id}`);
    }
    return { id: data.id, version: data.version, seq: data.seq, data: opened as T };
  }

  async putRecord(
    source: Source,
    id: string,
    baseVersion: number,
    value: unknown,
    category: "record" | "file" | "trash" = "record",
  ): Promise<Written> {
    const ciphertext = await this.vault.sealRecord(id, value);
    const { data } = await this.request<Written>(source, `records/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: { base_version: baseVersion, ciphertext, category },
    });
    return data;
  }

  async deleteRecord(source: Source, id: string, baseVersion: number): Promise<Written> {
    const { data } = await this.request<Written>(
      source,
      `records/${encodeURIComponent(id)}?base_version=${baseVersion}`,
      { method: "DELETE", body: {} },
    );
    return data;
  }

  // ── Encrypted Blobs (Single-part & Multipart) ─────────────────────────

  async blobsInfo(source: Source): Promise<{ enabled: boolean; max_bytes: number }> {
    const { data } = await this.request<{ enabled: boolean; max_bytes: number }>(source, "blobs");
    return data;
  }

  async uploadBlob(source: Source, id: string, rawBytes: Uint8Array): Promise<void> {
    const sealed = await this.vault.sealBlob(id, rawBytes);
    const { data: reserved } = await this.request<{ url: string }>(source, "blobs", {
      body: { id, size: sealed.length },
    });

    if (sealed.length <= MULTIPART_PART_BYTES || source !== "drive") {
      const putRes = await fetch(reserved.url, { method: "PUT", body: Buffer.from(sealed) });
      if (!putRes.ok) {
        throw new CliError("blob_upload_failed", `Blob upload failed with HTTP ${putRes.status}`, { status: putRes.status });
      }
      await this.request(source, `blobs/${encodeURIComponent(id)}/commit`, { body: {} });
      return;
    }

    // Multipart upload for Drive blobs > 8 MiB
    const { data: partUrls } = await this.request<string[]>(source, `blobs/${encodeURIComponent(id)}/parts`, {
      body: {},
    });
    const tags: string[] = [];
    for (let i = 0; i < partUrls.length; i++) {
      const slice = sealed.subarray(i * MULTIPART_PART_BYTES, (i + 1) * MULTIPART_PART_BYTES);
      const partRes = await fetch(partUrls[i], { method: "PUT", body: Buffer.from(slice) });
      if (!partRes.ok) {
        throw new CliError("blob_upload_failed", `Multipart part ${i + 1} failed with HTTP ${partRes.status}`, {
          status: partRes.status,
        });
      }
      const etag = partRes.headers.get("etag") ?? "";
      tags.push(etag);
    }
    await this.request(source, `blobs/${encodeURIComponent(id)}/parts`, { body: { tags } });
    await this.request(source, `blobs/${encodeURIComponent(id)}/commit`, { body: {} });
  }

  async downloadBlob(source: Source, id: string): Promise<Uint8Array> {
    const { data } = await this.request<{ url: string }>(source, `blobs/${encodeURIComponent(id)}`);
    const res = await fetch(data.url);
    if (!res.ok) {
      throw new CliError("blob_download_failed", `Blob download failed with HTTP ${res.status}`, { status: res.status });
    }
    const raw = new Uint8Array(await res.arrayBuffer());
    const opened = await this.vault.openBlob(id, raw);
    if (!opened) {
      throw new CliError("blob_decrypt_failed", `Failed to decrypt blob ${source}/${id}`);
    }
    return opened;
  }

  async deleteBlob(source: Source, id: string): Promise<void> {
    await this.request(source, `blobs/${encodeURIComponent(id)}`, { method: "DELETE", body: {}, allowStatus: [404] });
  }

  // ── Tasks Reminders ───────────────────────────────────────────────────

  async listReminders(): Promise<ReminderRow[]> {
    const { data } = await this.request<ReminderRow[]>("tasks", "reminders");
    return data;
  }

  async setReminder(recordId: string, fireAt: string | null): Promise<void> {
    await this.request("tasks", `reminders/${encodeURIComponent(recordId)}`, {
      method: "PUT",
      body: { fire_at: fireAt },
    });
  }

  // ── Shares (Drive / Notes) ────────────────────────────────────────────

  async listShares(source: "drive" | "notes"): Promise<OwnerShare[]> {
    const { data } = await this.request<OwnerShare[]>(source, "shares");
    return data;
  }

  async createShare(
    source: "drive" | "notes",
    body: { token: string; item_id: string; public: boolean; owner_key: string; ciphertext: string; expires_at?: number | null },
  ): Promise<OwnerShare> {
    const { data } = await this.request<OwnerShare>(source, "shares", { body });
    return data;
  }

  async deleteShare(source: "drive" | "notes", shareId: string): Promise<void> {
    await this.request(source, `shares/${encodeURIComponent(shareId)}`, { method: "DELETE", body: {} });
  }
}
