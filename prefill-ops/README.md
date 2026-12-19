# prefill ops

Errors, visitor analytics and logs for every prefill product, on the same server.

| Tool | What it shows | Where |
|---|---|---|
| Bugsink 2.7.1 | Errors from the apps and APIs | `https://errors.prefill.here` |
| Umami 3.5.1 | Visits to the public pages | SSH tunnel; `stats.prefill.here` only takes visits |
| Dozzle 11.6.2 | Live logs of every container | SSH tunnel only |
| `accounts-api stats` | Sign-ups and daily, weekly, monthly active users | on the server |

Memory is capped at 512 MB each for Bugsink and Umami and 128 MB for Dozzle. Freshly started and idle they used about
480 MB together (Bugsink 310, Umami 145, Dozzle 25). Check `free -h` on the server first.

## Set up, once

1. DNS: `errors` and `stats` records pointing at the server, **DNS only** (grey cloud), like the apps.
2. Copy this folder to `/opt/prefill-ops`, then:

   ```sh
   cd /opt/prefill-ops
   sh ops/setup.sh                 # writes .env, creates the databases
   docker compose --env-file .env -f compose.prod.yml up -d
   ```

3. Register the five public sites under the ids their pages send: `sh ops/add-sites.sh`.

   **Change Umami's default password** (`admin` / `umami`). The dashboard is not public, so reach
   it through a tunnel from your computer, then open <http://localhost:3001>:

   ```sh
   ssh -L 3001:127.0.0.1:3001 root@SERVER
   ```

4. Add the blocks from `shared-caddy.Caddyfile` to `/opt/prefill-code/Caddyfile` and reload:

   ```sh
   docker exec prefill-code-prod-caddy-1 caddy reload --config /etc/caddy/Caddyfile
   ```

   Also copy the `/bugs/*` block from each app's `deploy/shared-caddy.Caddyfile` again (it now
   drops the sign-in cookie).
5. Create your Bugsink login (it asks for the password):

   ```sh
   docker compose --env-file .env -f compose.prod.yml exec bugsink bugsink-manage createsuperuser
   ```

6. Daily backup and report cleanup:

   ```sh
   printf '37 3 * * * root /opt/prefill-ops/ops/backup-db.sh >> /var/log/prefill-ops.log 2>&1\n47 3 * * * root /opt/prefill-ops/ops/clean-errors.sh >> /var/log/prefill-ops.log 2>&1\n' > /etc/cron.d/prefill-ops
   ```

## Point the apps at Bugsink

In Bugsink create a team and a project for each row. Each project shows a DSN like
`https://<key>@errors.prefill.here/<id>`.

| Project | File on the server | Setting |
|---|---|---|
| accounts | `/opt/prefill-accounts/.env` | `SENTRY_DSN=http://<key>@errors.prefill.here:8000/<id>` |
| notes-api, journal-api, tasks-api | the app's `.env` | `SENTRY_DSN=http://<key>@errors.prefill.here:8000/<id>` |
| notes-web, journal-web, tasks-web | the app's `.env` | `VITE_SENTRY_DSN=https://<key>@<app>.prefill.here/bugs/<id>` |
| track | `/opt/prefill-track/.env` | `SENTRY_DSN=` the DSN as Bugsink shows it |

Servers report over the private network, on port 8000: `errors.prefill.here` there is Bugsink itself.
Leave `TRACKER_ORIGIN` empty. Then update and rebuild each (`git pull`, `up -d --build`); the
browser DSN is baked into the app image.

## Alert emails

Bugsink emails each project member when a new error appears or a resolved one comes back. Add to
`/opt/prefill-ops/.env` (with Resend, the password is the API key), then run `up -d` again:

```sh
EMAIL_HOST=smtp.resend.com
EMAIL_HOST_USER=resend
EMAIL_HOST_PASSWORD=<Resend API key>
ALERTS_FROM="prefill errors <hi@prefill.here>"
```

The address used is the one on your Bugsink account, and you must be a member of the project (on
the project's page, not only in the team).

## Logs

```sh
ssh -L 8888:127.0.0.1:8888 root@SERVER
```

Open <http://localhost:8888>. Docker keeps the last 50 MB per service. Dozzle reads the Docker
socket, which is as powerful as root, so never publish it.

## Active users

```sh
cd /opt/prefill-accounts
docker compose --env-file .env -f deploy/compose.prod.yml exec accounts-api accounts-api stats
```

## VPS maintenance

Dozzle connects through a private Unix socket. Deploy ops/log-proxy.Caddyfile
with compose.prod.yml. The log-proxy service only accepts GET and HEAD requests
for selected Docker endpoints. Treat the dashboard as sensitive because logs
and container metadata can include secrets. Keep it on localhost behind SSH.

The production host runs /opt/prefill-ops/ops/host-watch.sh through
/etc/cron.d/prefill-watch at minute 12 each hour. Check journalctl -t prefill-watch
or /run/prefill-watch.txt for local warnings. The SSH login banner reads that file.
Checks cover root disk usage at 75%, missing or empty database dumps within
26 hours, pending reboots and SSH password authentication. No external alerts
are sent. Check restore readiness separately.

When disk usage rises, inspect docker system df. To clear only unused build
cache older than 48 hours, run docker builder prune --all --filter until=48h
and review the confirmation. This can slow later builds.

SSH settings in /etc/ssh/sshd_config.d/10-prefill-limits.conf limit concurrent
unauthenticated sessions per source to eight with a 60 second login grace period.
Keep a working session open and test a separate login after any SSH change.

The production prefill-build-cache.timer runs at 00:40, 06:40, 12:40 and
18:40 UTC. It trims unused cache on the default Docker builder toward 16 GB.
This is a periodic target. Active builds and shared layers may exceed it.
To install from this directory as root, run

```sh
install -m 644 ops/prefill-build-cache.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now prefill-build-cache.timer
systemctl list-timers prefill-build-cache.timer
journalctl -u prefill-build-cache.service -n 20
```
