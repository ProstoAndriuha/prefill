import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

type StoredRec = { id: string; version: number; seq: number; deleted: boolean; ciphertext: string; category: string };

/**
 * In-memory zero-knowledge Prefill API server implementing the exact wire protocol of
 * accounts-api, notes-api, drive-api, journal-api, and tasks-api.
 * Verifies that all 7 products work end-to-end through real libsodium E2EE + CLI commands.
 */
export async function startMockPrefillServer() {
  type Account = {
    id: string;
    email: string;
    auth_key: string;
    kdf: Record<string, unknown>;
    keys: Record<string, string>;
  };
  const accounts = new Map<string, Account>();
  const sessions = new Map<string, string>(); // token -> email
  const records = new Map<string, Map<string, StoredRec>>(); // source -> id -> rec
  const seqBySource = new Map<string, number>();
  const blobs = new Map<string, Uint8Array>(); // `${source}/${id}` -> encrypted bytes
  const shares = new Map<string, Record<string, unknown>>();

  for (const s of ["drive", "notes", "journal", "tasks"]) {
    records.set(s, new Map());
    seqBySource.set(s, 0);
  }

  const readBody = async (req: IncomingMessage): Promise<Buffer> => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(typeof c === "string" ? Buffer.from(c) : c);
    return Buffer.concat(chunks);
  };

  const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  };

  const authedAccount = (req: IncomingMessage): Account | null => {
    const cookie = req.headers.cookie ?? "";
    const m = cookie.match(/prefill_session=([^;]+)/);
    const email = m ? sessions.get(m[1]) : undefined;
    return email ? (accounts.get(email) ?? null) : null;
  };

  let baseUrl = "";
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", baseUrl || "http://127.0.0.1");
    const method = req.method ?? "GET";

    // Direct presigned blob upload/download endpoint
    if (url.pathname.startsWith("/_blob/")) {
      const key = decodeURIComponent(url.pathname.slice("/_blob/".length));
      if (method === "PUT") {
        const buf = await readBody(req);
        blobs.set(key, new Uint8Array(buf));
        res.writeHead(200, { etag: '"mock-etag"' });
        res.end();
        return;
      }
      if (method === "GET") {
        const data = blobs.get(key);
        if (!data) return json(res, 404, { error: "not_found" });
        res.writeHead(200, { "content-type": "application/octet-stream" });
        res.end(Buffer.from(data));
        return;
      }
    }

    const parts = url.pathname.split("/").filter(Boolean);
    const source = parts[0];
    if (!["drive", "notes", "journal", "tasks"].includes(source) || parts[1] !== "api") {
      return json(res, 404, { error: "not_found" });
    }
    const sub = parts.slice(2).join("/");

    // Auth routes
    if (sub === "auth/prelogin" && method === "POST") {
      const body = JSON.parse((await readBody(req)).toString("utf8"));
      const acct = accounts.get(body.email);
      if (!acct) return json(res, 404, { error: "not_found" });
      return json(res, 200, acct.kdf);
    }
    if (sub === "auth/signup" && method === "POST") {
      const body = JSON.parse((await readBody(req)).toString("utf8"));
      const acct: Account = {
        id: randomUUID(),
        email: body.email,
        auth_key: body.auth_key,
        kdf: body.kdf,
        keys: body.keys,
      };
      accounts.set(acct.email, acct);
      const token = randomUUID();
      sessions.set(token, acct.email);
      return json(
        res,
        200,
        {
          user: { id: acct.id, email: acct.email, email_verified: true, recovery_key_set: true },
          plan: { id: "free", name: "Free", storage_limit_bytes: 100 * 1024 * 1024, storage_used_bytes: 0 },
          kdf: acct.kdf,
          keys: acct.keys,
        },
        { "set-cookie": `prefill_session=${token}; Path=/; HttpOnly` },
      );
    }
    if (sub === "auth/login" && method === "POST") {
      const body = JSON.parse((await readBody(req)).toString("utf8"));
      const acct = accounts.get(body.email);
      if (!acct || acct.auth_key !== body.auth_key) return json(res, 401, { error: "invalid_credentials" });
      const token = randomUUID();
      sessions.set(token, acct.email);
      return json(
        res,
        200,
        {
          user: { id: acct.id, email: acct.email, email_verified: true, recovery_key_set: true },
          plan: { id: "free", name: "Free", storage_limit_bytes: 100 * 1024 * 1024, storage_used_bytes: 0 },
          kdf: acct.kdf,
          keys: acct.keys,
        },
        { "set-cookie": `prefill_session=${token}; Path=/; HttpOnly` },
      );
    }
    if (sub === "auth/logout" && method === "POST") {
      const cookie = req.headers.cookie ?? "";
      const m = cookie.match(/prefill_session=([^;]+)/);
      if (m) sessions.delete(m[1]);
      return json(res, 200, { ok: true });
    }

    const acct = authedAccount(req);
    if (!acct) return json(res, 401, { error: "unauthorized" });

    if (sub === "account/me" && method === "GET") {
      return json(res, 200, {
        user: { id: acct.id, email: acct.email, email_verified: true, recovery_key_set: true },
        plan: { id: "free", name: "Free", storage_limit_bytes: 100 * 1024 * 1024, storage_used_bytes: 0 },
        kdf: acct.kdf,
        keys: acct.keys,
      });
    }

    // Records routes
    const store = records.get(source)!;
    if (sub === "records" && method === "GET") {
      const since = Number(url.searchParams.get("since") ?? "0");
      const list = [...store.values()].filter((r) => r.seq > since).sort((a, b) => a.seq - b.seq);
      const next = list.length ? list[list.length - 1].seq : since;
      return json(res, 200, { records: list, next, more: false });
    }
    if (parts[2] === "records" && parts[3]) {
      const id = decodeURIComponent(parts[3]);
      if (method === "GET") {
        const rec = store.get(id);
        if (!rec || rec.deleted) return json(res, 404, { error: "not_found" });
        return json(res, 200, rec);
      }
      if (method === "PUT") {
        const body = JSON.parse((await readBody(req)).toString("utf8"));
        const cur = store.get(id);
        const curVer = cur && !cur.deleted ? cur.version : 0;
        if (body.base_version !== curVer) return json(res, 409, { error: "version_conflict" });
        const seq = (seqBySource.get(source) ?? 0) + 1;
        seqBySource.set(source, seq);
        const next: StoredRec = {
          id,
          version: curVer + 1,
          seq,
          deleted: false,
          ciphertext: body.ciphertext,
          category: body.category ?? "record",
        };
        store.set(id, next);
        return json(res, 200, { version: next.version, seq, storage_used_bytes: 1024 });
      }
      if (method === "DELETE") {
        const baseVer = Number(url.searchParams.get("base_version") ?? "0");
        const cur = store.get(id);
        if (!cur || cur.deleted) return json(res, 404, { error: "not_found" });
        if (baseVer !== cur.version) return json(res, 409, { error: "version_conflict" });
        const seq = (seqBySource.get(source) ?? 0) + 1;
        seqBySource.set(source, seq);
        store.set(id, { ...cur, deleted: true, version: cur.version + 1, seq, ciphertext: "" });
        return json(res, 200, { version: cur.version + 1, seq, storage_used_bytes: 0 });
      }
    }

    // Blobs routes
    if (sub === "blobs" && method === "GET") {
      return json(res, 200, { enabled: true, max_bytes: 100 * 1024 * 1024 });
    }
    if (sub === "blobs" && method === "POST") {
      const body = JSON.parse((await readBody(req)).toString("utf8"));
      return json(res, 200, { url: `${baseUrl}/_blob/${encodeURIComponent(`${source}/${body.id}`)}` });
    }
    if (parts[2] === "blobs" && parts[3] && parts[4] === "commit" && method === "POST") {
      return json(res, 200, { ok: true });
    }
    if (parts[2] === "blobs" && parts[3] && !parts[4]) {
      const id = decodeURIComponent(parts[3]);
      const key = `${source}/${id}`;
      if (method === "GET") return json(res, 200, { url: `${baseUrl}/_blob/${encodeURIComponent(key)}` });
      if (method === "DELETE") {
        blobs.delete(key);
        return json(res, 200, { ok: true });
      }
    }

    // Shares routes
    if (sub === "shares" && method === "GET") {
      return json(res, 200, [...shares.values()]);
    }
    if (sub === "shares" && method === "POST") {
      const body = JSON.parse((await readBody(req)).toString("utf8"));
      const share = { id: randomUUID(), ...body, revision: 1, updated_at: Date.now(), expires_at: null, grants: [] };
      shares.set(share.id, share);
      return json(res, 200, share);
    }
    if (parts[2] === "shares" && parts[3] && method === "DELETE") {
      shares.delete(parts[3]);
      return json(res, 200, { ok: true });
    }

    return json(res, 404, { error: "not_found" });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  assert(addr && typeof addr === "object");
  baseUrl = `http://127.0.0.1:${addr.port}`;
  return { baseUrl, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}
