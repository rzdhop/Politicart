# Self-hosting the game server

Status: a recipe given to the owner on 2026-12-25. It was **never run**: the
session that wrote it had no Docker. Treat every step as untested.

The server only simulates races; rendering happens in the browser, so the
machine needs no GPU. Requirements: Docker, a domain name pointing at the
machine, ports 80 and 443 open.

## Files

`docker-compose.yml`, at the repository root on the server:

```yaml
services:
  app:
    build: .
    restart: unless-stopped
    env_file: .env.production   # never commit this file
    environment:
      HOST: 0.0.0.0
      TRUST_PROXY: first        # one proxy (Caddy) in front
      POLITIKART_MAX_RACES: "16"
  caddy:
    image: caddy:2
    restart: unless-stopped
    ports: ["80:80", "443:443"]
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
volumes:
  caddy_data:
```

`Caddyfile` (the HTTPS certificate is automatic; WebSockets pass through
`reverse_proxy`):

```
play.example.com {
  reverse_proxy app:8080
}
```

## Steps

1. Clone the repository on the server.
2. Create `.env.production` with `DATABASE_URL`, `POLITIKART_ADMIN_USER` and
   `POLITIKART_ADMIN_PASSWORD_HASH`, copied from the Render settings on the
   machine itself. Keeping the same Neon database keeps every account.
3. Replace `play.example.com` with the real domain, then
   `docker compose up -d --build`.
4. Check `https://<domain>/api/kr`, then play.
5. Keep Render as a fallback for a few days before switching it off.

## Notes

- Without a public IP, a Cloudflare tunnel replaces Caddy and the open ports.
- Sessions are tied to the site's address: on a new domain, players sign in
  again.
- 16 concurrent races is the repository's default (`.env.example`); the
  machine was not measured.
- The image builds the client with the service worker off
  (`ARG POLITIKART_SW=off` in the Dockerfile).
- Background and alternatives: `docs/PLAN.md`, section 5.
