# The Politikart game server: the built game plus team races, on one port.
#
#   docker build -t politikart .
#   docker run --rm -p 8080:8080 politikart      # http://localhost:8080/
#
# Stage 1 builds the design system and the game. Stage 2 keeps only what the
# server runs: its own sources, the engine it imports from apps/game/src/engine,
# the built game it serves, and the server's production dependencies.

FROM node:26.10.0-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/ui/package.json packages/ui/
COPY apps/game/package.json apps/game/
COPY apps/server/package.json apps/server/
RUN npm ci --no-audit --no-fund
COPY packages/ui packages/ui
COPY apps/game apps/game
# The service worker (offline cache of the client) is off in this image: the build ships the kill switch, which also
# removes a worker an earlier build installed. `docker build --build-arg POLITIKART_SW=on .` turns it back on.
ARG POLITIKART_SW=off
ENV POLITIKART_SW=$POLITIKART_SW
RUN npm run build -w @politikart/ui && npm run build -w @politikart/game

FROM node:26.10.0-bookworm-slim
# Accounts go to a JSON file under /data unless DATABASE_URL names a Postgres
# database. Mount a volume on /data or they are lost with the container.
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0 POLITIKART_DATA=/data/politikart-accounts.json
RUN mkdir -p /data && chown node:node /data
# jemalloc gives a finished race's memory back to the machine; glibc's allocator keeps it (measured: about 400 MB
# held after eight races, against about 115 MB). The bare library name resolves on amd64 and on arm64.
RUN apt-get update && apt-get install -y --no-install-recommends libjemalloc2 && rm -rf /var/lib/apt/lists/*
ENV LD_PRELOAD=libjemalloc.so.2
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/ui/package.json packages/ui/
COPY apps/game/package.json apps/game/
COPY apps/server/package.json apps/server/
RUN npm ci --omit=dev --no-audit --no-fund --workspace=@politikart/server && npm cache clean --force
COPY apps/server/src apps/server/src
COPY apps/game/src/engine apps/game/src/engine
COPY --from=build /app/apps/game/dist apps/game/dist
USER node
EXPOSE 8080
# The image has no curl: Node asks its own server. /api/kr does not touch the database.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/kr').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
# 192 MB for the main thread's heap (it uses about 10); each race thread has its own limit (apps/server/src/race.js).
CMD ["node", "--max-old-space-size=192", "apps/server/src/main.js"]
