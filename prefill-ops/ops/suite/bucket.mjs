// In-memory test double for the local suite. It deliberately interrupts the
// second multipart PUT once. Never point production clients at this fixture.
import { createServer } from "node:http";
import { bucketPort, previewOrigin } from "./ports.mjs";
const objects = new Map(),
  pending = new Map();
const interrupted = new Set();
export function startBucket() {
  createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", previewOrigin);
    res.setHeader("Access-Control-Allow-Methods", "PUT, GET, HEAD, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "*");
    res.setHeader("Access-Control-Expose-Headers", "ETag");
    if (req.method === "OPTIONS") return res.end();
    const { pathname: key, searchParams: q } = new URL(req.url, "http://127.0.0.1");
    const data = [];
    for await (const c of req) data.push(c);
    const body = Buffer.concat(data);
    if (req.method === "POST" && q.has("uploads")) {
      pending.set(key, []);
      return res.end("<InitiateMultipartUploadResult><UploadId>local-test</UploadId></InitiateMultipartUploadResult>");
    }
    if (req.method === "POST" && q.has("uploadId")) {
      objects.set(key, Buffer.concat(pending.get(key)));
      pending.delete(key);
      return res.end("<CompleteMultipartUploadResult/>");
    }
    if (req.method === "PUT") {
      const n = Number(q.get("partNumber"));
      if (n === 2 && !interrupted.has(key)) {
        interrupted.add(key);
        res.statusCode = 503;
        return res.end();
      }
      if (n) pending.get(key)[n - 1] = body;
      else objects.set(key, body);
      res.setHeader("ETag", '"part' + n + '"');
      return res.end();
    }
    if (req.method === "DELETE") {
      objects.delete(key);
      pending.delete(key);
      return res.end();
    }
    const value = objects.get(key);
    if (!value) {
      res.statusCode = 404;
      return res.end();
    }
    res.setHeader("Content-Length", value.length);
    res.end(value);
  }).listen(bucketPort, "127.0.0.1");
  return { R2_ENDPOINT: "http://127.0.0.1:" + bucketPort, R2_BUCKET: "test", R2_ACCESS_KEY_ID: "test", R2_SECRET_ACCESS_KEY: "test" };
}
