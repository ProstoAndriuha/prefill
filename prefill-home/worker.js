// Edge routing for prefill.here.
//
// The apex domain belongs to this Worker: static files come from ./public and Learn has its own
// route (prefill.here/learn*) on the prefill-learn Worker. The seven apps run on the prefill VPS
// under their own paths. A Worker on the apex forwards those prefixes to the VPS
// (where the shared Caddy serves each path handler) so one origin covers the home page and every
// app, including the shared host-only sign-in cookie and same-origin service workers.

const APPS = [
  ...["drive","docs","sheets", "books", "code"].map(id=>({prefix:"/"+id,origin:"https://notes.prefill.here"})),
  { prefix: "/notes", origin: "https://notes.prefill.here" },
  { prefix: "/journal", origin: "https://journal.prefill.here" },
  { prefix: "/tasks", origin: "https://tasks.prefill.here" },
];

function appFor(pathname) {
  return APPS.find(({ prefix }) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // The old Learn address redirects to its path on the apex.
    if (url.hostname === "learn.prefill.here") {
      return Response.redirect(`https://prefill.here/learn${url.pathname}${url.search}`, 308);
    }

    // A neutral account entry point uses the shared shell without changing the public URL.
    if (/^\/(login|signup|recover)\/?$/.test(url.pathname)) {
      url.pathname = "/drive/" + url.pathname.split("/")[1];
    }
    const app = appFor(url.pathname);

    if (app) {
      const target = new URL(url.pathname + url.search, app.origin);
      const headers = new Headers(request.headers);
      // The origin host is only an implementation detail; Caddy matches its site block by host.
      headers.delete("host");
      // Caddy trusts Cloudflare's ranges (trusted_proxies) and reads the visitor IP from here
      // rather than rate-limiting every request against a Worker egress address.
      const clientIp = request.headers.get("cf-connecting-ip");
      if (clientIp) headers.set("x-forwarded-for", clientIp);
      else headers.delete("x-forwarded-for");

      const upstream = await fetch(
        new Request(target, {
          method: request.method,
          headers,
          body: request.body,
          redirect: "manual",
        }),
        { redirect: "manual" },
      );

      // Keep any origin-host redirect on prefill.here.
      const location = upstream.headers.get("location");
      if (location) {
        try {
          const origin = new URL(app.origin);
          const resolved = new URL(location, target);
          if (resolved.hostname === origin.hostname) {
            const out = new Headers(upstream.headers);
            out.set("location", resolved.pathname + resolved.search + resolved.hash);
            return new Response(upstream.body, {
              status: upstream.status,
              statusText: upstream.statusText,
              headers: out,
            });
          }
        } catch {
          // Leave an unparseable Location header untouched.
        }
      }
      return upstream;
    }

    return env.ASSETS.fetch(request);
  },
};
