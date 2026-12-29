// Keep the existing snippet names and public URLs. Only /api/* may reach
// the Rust process. Internal requests never pass through this edge.
const products = {
  notes: ["notes", "drive", "docs", "sheets", "books", "code"],
  journal: ["journal"],
  tasks: ["tasks"],
};

function routes(app) {
  const service = ["docs", "sheets", "books"].includes(app) ? "drive" : app;
  const paths = app === "tasks"
    ? "/api/records /api/records/* /api/blobs /api/blobs/* /api/reminders /api/reminders/* /api/push/* /api/health"
    : app === "code" ? "/api/* /llm/* /portal/*" : "/api/*";
  return `
  redir /${app} /${app}/ 308
  handle_path /${app}/* {
    encode zstd gzip
    @account_${app} path /api/auth/* /api/account /api/account/* /api/billing /api/billing/*
    handle @account_${app} {
      rewrite * /accounts{uri}
      reverse_proxy prefill-api:8090 {
        header_up X-Prefill-App ${app}
      }
    }
    @product_${app} path ${paths}
    handle @product_${app} {
      rewrite * /${service}{uri}
      reverse_proxy prefill-api:8090
    }
    @blocked_${app} path /internal /internal/* /api /api/*
    handle @blocked_${app} {
      respond 404
    }
    handle_path /bugs/* {
      reverse_proxy bugsink:8000 {
        header_up Host {$ERRORS_ADDRESS:errors.prefill.here}
        header_up -Cookie
      }
    }
    handle {
      rewrite * /${app}{uri}
      reverse_proxy prefill-web:8101
    }
  }`;
}

for (const [group, apps] of Object.entries(products)) {
  console.log(`(prefill_${group}) {${apps.map(routes).join("")}
}

${group}.prefill.here {
  ${group === "notes" ? "import prefill_notes\n  handle {\n    redir https://prefill.here/notes/ 308\n  }" : `redir https://prefill.here/${group}/ 308`}
}`);
}
