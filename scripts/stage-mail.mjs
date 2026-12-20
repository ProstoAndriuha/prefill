// Local-only accounts API verification and recovery smoke test.
import { execFileSync } from "node:child_process";
import { parseEnv } from "node:util";
import { readFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";

const container = "prefill-stage-prefill-api-1";
const base = "http://127.0.0.1:19505";
const docker = (...args) => execFileSync("docker", args, {
  encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 32 * 1024 * 1024,
});
class SmokeError extends Error {}
const check = (ok, message) => { if (!ok) throw new SmokeError(message); };
const random = n => randomBytes(n).toString("base64url");
const kdf = () => ({ salt: random(16), opslimit: 3, memlimit_kib: 65536 });

async function request(path, body, expected, cookie) {
  const response = await fetch(base + "/notes/api/" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(cookie ? { cookie } : {}),
      "x-prefill-app": "notes",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  check(response.status === expected, `${path}: expected ${expected}, got ${response.status}`);
  const data = await response.json();
  return { data, cookie: response.headers.get("set-cookie")?.split(";")[0] };
}

async function smtpToken(email) {
  const mailpit = "http://127.0.0.1:19507";
  const get = async path => {
    const response = await fetch(mailpit + path, {
      redirect: "error", signal: AbortSignal.timeout(10000),
    });
    check(response.ok, "Local Mailpit request failed");
    return response.json();
  };
  const list = await get("/api/v1/messages");
  const message = list.messages?.find(m => m.To?.some(to => to.Address?.toLowerCase() === email)
    && m.Subject === "Verify your email for prefill");
  if (!message) return undefined;
  const detail = await get("/api/v1/message/" + encodeURIComponent(message.ID));
  return detail.Text?.match(/#token=([A-Za-z0-9_-]+)/)?.[1];
}

async function main() {
  const inspect = JSON.parse(docker("inspect", container))[0];
  const env = parseEnv(readFileSync(".preview/stage/config/accounts.env", "utf8"));
  check(env.REQUIRE_EMAIL_VERIFICATION === "true", "Local container must require verification");
  check(!env.LOOPS_API_KEY && !env.RESEND_API_KEY, "External mail transport must be disabled");
  {
    const host = new URL(env.SMTP_URL).hostname;
    check(host === "mailpit" || host === "prefill-stage-mailpit-1", "SMTP must target the local Mailpit container");
  }
  const bindings = Object.values(inspect.NetworkSettings.Ports ?? {}).flat().filter(Boolean);
  check(bindings.some(p => p.HostPort === "19505" && ["127.0.0.1", "::1"].includes(p.HostIp)), "Container does not publish the expected local port");
  const email = `stage-${randomUUID()}@example.invalid`;
  const auth = random(32);
  const recovery = random(32);
  const signup = await request("auth/signup", {
    email, auth_key: auth, kdf: kdf(),
    keys: {
      wrapped_account_key: random(72), recovery_wrapped_account_key: random(72),
      public_key: random(32), wrapped_private_key: random(72), recovery_auth_key: recovery,
    },
  }, 201);
  check(signup.data.user.email_verified === false && signup.cookie, "Signup should create an unverified session");
  let token;
  for (let attempt = 0; attempt < 30 && !token; attempt++) {
    token = await smtpToken(email);
    if (!token) await new Promise(resolve => setTimeout(resolve, 500));
  }
  check(token, "Verification link was not found in local mail capture");
  await request("auth/verify-email", { token }, 200);
  await request("auth/verify-email", { token }, 400);
  const login = await request("auth/login", { email, auth_key: auth }, 200);
  check(login.data.user.email_verified === true && login.cookie, "Login should return verified user");
  const proof = await request("auth/recover/start", { email, recovery_auth_key: recovery }, 200);
  check(proof.data.recovery_wrapped_account_key, "Recovery should return wrapped account key");
  const newAuth = random(32), newRecovery = random(32);
  const recovered = await request("auth/recover/finish", {
    email, recovery_auth_key: recovery, auth_key: newAuth, kdf: kdf(),
    wrapped_account_key: random(72), recovery_wrapped_account_key: random(72),
    new_recovery_auth_key: newRecovery,
  }, 200);
  check(recovered.cookie && recovered.data.user.email_verified, "Recovery should return verified session");
  await request("auth/login", { email, auth_key: auth }, 401);
  await request("auth/recover/start", { email, recovery_auth_key: recovery }, 401);
  await request("auth/login", { email, auth_key: newAuth }, 200);
  console.log("Local signup, email verification, replay rejection, login and recovery passed.");
}

main().catch(error => {
  // Avoid leaking tokens, cookies, credentials, logs or response bodies on failure.
  console.error(error instanceof SmokeError ? error.message : "Local mail smoke test failed. Check container configuration and API status.");
  process.exitCode = 1;
});
