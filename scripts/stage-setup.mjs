import {randomBytes} from "node:crypto";
import {mkdirSync, readFileSync, writeFileSync, existsSync} from "node:fs";
import {parseEnv} from "node:util";
import {execFileSync} from "node:child_process";

const root = ".preview/stage/";
mkdirSync(".preview", {mode:0o700, recursive:true});
mkdirSync(root+"config", {recursive:true});
const write = (file, data) => writeFileSync(root+file, data, {mode:0o644});
const settings = (file, env) => write(file, Object.entries(env).map(([k,v])=>k+'='+v).join('\n')+'\n');
const key = () => randomBytes(32).toString("hex");
const modules = ["accounts", "notes", "drive", "journal", "tasks"];
const origin = "http://127.0.0.1:19505";
const smtp = process.argv.includes("--smtp");

if (!existsSync(root+"db.env")) {
  settings("objects.env", {RUSTFS_ACCESS_KEY: key().slice(0,16), RUSTFS_SECRET_KEY:key().slice(0,36)});
  const internal = key();
  let sql = "REVOKE CREATE ON SCHEMA public FROM PUBLIC;\n";
  for (const name of modules) {
    const password = key(), role = "prefill_"+name;
    sql += `CREATE ROLE ${role} LOGIN PASSWORD '${password}';\nCREATE SCHEMA ${role} AUTHORIZATION ${role};\n`;
    const common = {DATABASE_SCHEMA:role,
      DATABASE_URL:`postgres://${role}:${password}@stage-db/stage`, INTERNAL_TOKEN:internal, TRUST_PROXY:true};
    if (name==="accounts") {
      const apps = ["notes","journal","tasks","drive","docs","sheets", "books"];
      settings("config/accounts.env",{...common,BIND_ADDR:"0.0.0.0:8090",AUTH_SECRET:key(),COOKIE_SECURE:false,
        APPS:apps.map(a=>a+"="+origin+"/"+a+(modules.includes(a)?"|http://127.0.0.1:8090/"+a:"")).join(","),
        POLAR_SERVER:"sandbox",POLAR_WEBHOOK_SECRET:key()});
    } else {
      const o = parseEnv(readFileSync(root+"objects.env","utf8"));
      settings("config/"+name+".env",{...common, APP_ID:name,
        R2_ENDPOINT:"http://127.0.0.1:19506", R2_BUCKET:"prefill-stage", R2_ACCESS_KEY_ID:o.RUSTFS_ACCESS_KEY,
        R2_SECRET_ACCESS_KEY:o.RUSTFS_SECRET_KEY,
        ...(name==="tasks"?{VAPID_PRIVATE_KEY:randomBytes(32).toString("base64url"),VAPID_SUBJECT:"mailto:test@example.org"}:{})});
    }
  }
  write("init.sql",sql);
  settings("db.env",{POSTGRES_DB:"stage",POSTGRES_PASSWORD:key()});
}
const a = parseEnv(readFileSync(root+"config/accounts.env","utf8"));
settings("config/accounts.env",{...a,REQUIRE_EMAIL_VERIFICATION:smtp, LOOPS_API_KEY:"", RESEND_API_KEY:"", SMTP_URL:"smtp://mailpit:1025",
  MAIL_FROM:"test@example.org",POLAR_SERVER:"sandbox",POLAR_ACCESS_TOKEN:"fixture",
  POLAR_PRODUCT_MONTHLY:"stage-month",
  POLAR_PRODUCT_YEARLY:"stage-year"});
const rules = execFileSync(process.execPath, ["scripts/edge.mjs"], {encoding:"utf8"});
const snippets = rules.match(/^\(prefill_\w+\) \{[\s\S]*?^\}/gm);
if(snippets?.length!==3) throw Error("Missing edge snippets");
write("Caddyfile",`{
 admin off
 auto_https off
}
${snippets.join("\n")}
:19505 {
 import prefill_notes
 import prefill_journal
 import prefill_tasks
 respond 404
}
:19506 {
 reverse_proxy objects:9000
}
`);
