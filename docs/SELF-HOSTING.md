# Self-hosting the game server

Status (2026-12-25): the compose file was validated with `docker compose
config`; the image was **never built** (no Docker daemon in the sessions that
wrote this). Build it once on the machine and check the steps below before
pointing players at it.

The server only simulates races; rendering happens in the browser, so the
machine needs no GPU. It is meant to share a machine with other projects: the
compose file caps what it may take (2 CPUs, 1,280 MB, 256 threads) and
publishes no port.

## How it is reached

```
player -> Cloudflare -> cloudflared (container) -> app:8080 (container)
```

A Cloudflare Tunnel: `cloudflared` dials out to Cloudflare, so the machine
needs no public address and no open port, and ports 80 and 443 stay free for
whatever else runs there. There is no Caddy: Cloudflare holds the certificate.

## Files

- `docker-compose.yml`, at the repository root: the two containers and their
  limits.
- `.env.production` (create it, `chmod 600`, never commit):

  ```
  DATABASE_URL='postgres://...'
  POLITIKART_ADMIN_USER=...
  POLITIKART_ADMIN_PASSWORD_HASH='scrypt$...$...'
  ```

  Keep the single quotes: the hash contains `$`, and so may the database
  password. Copy the three values from the Render settings. Keeping the same
  Neon database keeps every account.
- `.env.cloudflared` (create it, `chmod 600`, never commit):
  `TUNNEL_TOKEN=...`, from the Cloudflare dashboard (Zero Trust, Networks,
  Tunnels, create a tunnel, Docker). In the tunnel's public hostname, the
  service is `http://app:8080`.

## Steps

1. Clone the repository on the machine and create the two files above.
2. `TAG=$(git rev-parse --short HEAD) docker compose up -d --build`
3. `docker compose ps`: both containers turn `healthy`. The app is healthy
   only when its accounts are in Postgres, and `cloudflared` starts only once
   the app is healthy: a missing `DATABASE_URL` keeps the site closed instead
   of quietly keeping accounts in memory.
4. `docker compose logs app` shows `admin: enabled for the account "…"`.
5. Open `https://<domain>/api/kr`, then play a team race from two browsers.
6. Signed in as the admin, read `/api/admin/live`: the `addr` of your own
   connection must be your own public address. If it is Cloudflare's or the
   container's, `TRUST_PROXY` is wrong and every player would share one
   address for the sign-up and login limits.
7. Keep Render as a fallback for a few days before switching it off.

## Deploying a new version

```
git pull
TAG=$(git rev-parse --short HEAD) docker compose up -d --build
```

On the stop, the server refuses new races and new connections, gives the
races under way 60 seconds to finish (`POLITIKART_DRAIN_S`), then closes
every connection. The pages reconnect by themselves within seconds, but the
rooms are gone with the old process: players find themselves in the lobby. To go back: `TAG=<previous sha> docker compose up -d`.

A restart does lose two things, both in memory: the solo races being played at
that moment are not paid (their start tickets are gone; the game says so on
the results screen), and a team race still running after the 60 seconds ends
without results.

## Cloudflare settings for the domain

- Off: Rocket Loader, Email Obfuscation, Web Analytics injection, Bot Fight
  Mode, Always Online. Each rewrites or blocks something the game loads.
- WebSockets: on (the default).
- Cache rule: bypass for `/api/*`, `/ws` and `/sw.js`. The hashed files under
  `/assets/` can be cached for a year; the server already says so.

## Settings

| Variable | In the compose file | Meaning |
|---|---|---|
| `TRUST_PROXY` | `cloudflare` | The player's address is the `CF-Connecting-IP` header. Right only because nothing but `cloudflared` reaches the container. |
| `POLITIKART_MAX_RACES` | `12` | Team races at once; each is a thread of at most 64 MB of heap. |
| `POLITIKART_DRAIN_S` | `60` | Seconds races get to finish on a stop. |
| `POLITIKART_HOLD_S` | unset (20) | Seconds a player whose socket closed keeps their seat in a team race; they come back to the same race (Cloudflare and `cloudflared` reset WebSockets at each of their releases). `0`: no hold. |
| `POLITIKART_MAX_CONNS` | unset (2,000) | WebSocket connections in all. |
| `POLITIKART_MAX_CONNS_PER_ADDR` | unset (32) | WebSocket connections from one address (IPv6: one /64). |
| `cpus`, `mem_limit` | `2.0`, `1280m` | What Politikart may take from the machine. For 16 races: `mem_limit: 1536m`. For 8: `768m`. |

## Notes

- Sessions are tied to the site's address: on a new domain, players sign in
  again.
- The image builds the client with the service worker off
  (`ARG POLITIKART_SW=off` in the Dockerfile).
- The image preloads jemalloc so a finished race's memory goes back to the
  machine. Check after the first build:
  `docker compose exec app sh -c 'grep -c jemalloc /proc/1/maps'` prints a
  number above 0.
- Measurements and reasoning: `docs/reviews/R02.md` (memory), `R04.md`
  (Cloudflare), `R14.md` (deployment), and `docs/PLAN.md`, section 5.
