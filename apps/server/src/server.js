// The game server: the built game over HTTP, and rooms over a WebSocket, on
// one origin and one port (DEC-014).
//
//   GET /api/kr   -> {"kr":"server",...}  the client's "is the game server
//                    up?" probe; the Multijoueur button shows only when it
//                    answers. Open to every origin (CORS), so a static build
//                    elsewhere (GitHub Pages) can probe a remote server.
//   /api/register, /api/login, /api/logout, /api/me, /api/progress
//                 -> accounts (accounts.js), open to every origin
//   /api/shop/char, /api/shop/part, /api/box/open, /api/stats/friends
//                 -> the politicoins economy (economy.js), the account's own
//   GET /api/roster, PUT /api/admin/roster
//                 -> the admin's cast (roster.js): public read, admin write
//   /api/admin/stats, /api/admin/users, /api/admin/live, /api/admin/users/ban,
//   /api/admin/users/unban, /api/admin/users/logout, /api/admin/rooms/close,
//   /api/admin/connections/kick, /api/admin/coins
//                 -> the admin's dashboard (dashboard.js), admin only
//   GET /*        -> apps/game/dist, read-only, no directory escapes; hashed
//                    assets immutable, the rest with ETag/304, text assets from
//                    their precompressed siblings (DEC-055)
//   WS  /ws       -> the lobby protocol below; races run in a worker
//
// Client -> server: hello {name, token?} | create | join {code} | set {team,
// charId, ready} | track {trackIdx} | start | leave | input {seq, c, item,
// power} (during a race) | ping {n, at} | friends | friendAdd {name} | friendAccept {id} | friendRemove {id}
// | invite {id} | godJoin {code, style} (the admin enters a room as a god,
// DEC-030, mid-race included) | god {code?, cmd} (the admin changes any room
// at will, DEC-031: lobby commands here, race commands in the worker).
// Server -> client: welcome {id, profile} | room {room} | error {msg} |
// notice {msg} | race {...} | snap {...} | pong {n, at} | results {...} | profile {profile,
// gained, coins, bonus} | friends {list} | invite {from: {id, name}, code}.
// Every message is one JSON object with a `t`. Inputs and pings are handled
// the moment they arrive, ahead of the connection's queue (DEC-052): a slow
// hello must not hold a race's controls up, nor skew the round trip.
//
// A connection that says hello with a valid session token is that account:
// its friends see it online, it can create rooms, invite friends into them,
// and earns experience, politicoins and stats from team races (economy.js
// settleRace). Without a token it is a guest, who may only join a room (by
// code or by invitation) with the starters.
// Every player's kart style (their Garage edits) rides on create, join and
// set, is cleaned by the lobby and stripped of what the account does not own
// (DEC-035; a guest owns the commons only), and reaches every client with
// the race grid.

import { randomUUID } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';

import { WebSocketServer } from 'ws';

import { emptyOwned } from '../../game/src/engine/catalog.js';
import { TRACKS } from '../../game/src/engine/data.js';
import { levelFromXp } from '../../game/src/engine/progress.js';
import { accountApi, addressKey, clientAddress } from './accounts.js';
import { dashboardApi, recordRace, recordSolo } from './dashboard.js';
import { bonusOf, economyApi, settleRace } from './economy.js';
import { cleanName, newCode, Room } from './lobby.js';
import { rosterApi } from './roster.js';
import { openFileStore } from './store.js';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.map': 'application/json', '.txt': 'text/plain; charset=utf-8', '.webp': 'image/webp',
};

// 2 since DEC-049: the race start message carries the seed, and a client refuses one without it.
// 3 since DEC-052: inputs are numbered, a player's snapshot carries ack/n/me, HUD-only kart fields travel in me alone.
export const PROTOCOL = 5;
/** A connection whose page is hidden is sent one race snapshot in this many. */
const HIDDEN_EVERY = 15;
/** What a page built for another protocol is told; every version of the client shows an error's text. */
const STALE = 'Nouvelle version du jeu : rechargez la page.';
/** A socket with more than this queued unsent is not sent snapshots until it drains (DEC-052): the next one supersedes the skipped. */
export const MAX_BUFFERED = 64 * 1024;
/** A socket with more than this queued unsent is closed: it is not reading. */
const SEND_LIMIT = 1024 * 1024;
// What one server gives out, so that no client can take it all. A race is a thread stepping at 60 Hz: MAX_RACES of
// them at once (POLITIKART_MAX_RACES). A socket costs memory and a ping: MAX_CONNS in all. A connection drives at a
// screen's rate, up to 240 Hz, plus its pings (FAST_PER_S), and clicks through a lobby far slower (SLOW_PER_10S):
// one that sends more is not a player and is closed.
// One address may hold MAX_CONNS_PER_ADDR of the sockets (POLITIKART_MAX_CONNS_PER_ADDR): a household or a phone
// operator's shared address fits, one machine opening them all does not.
const MAX_RACES = Number(process.env.POLITIKART_MAX_RACES) || 16, FAST_PER_S = 600, SLOW_PER_10S = 100;
const MAX_CONNS = Number(process.env.POLITIKART_MAX_CONNS) || 2000, MAX_CONNS_PER_ADDR = Number(process.env.POLITIKART_MAX_CONNS_PER_ADDR) || 32;
/**
 * The headers every page and file goes out with. The policy lets the page
 * load only its own scripts (no inline one, no eval: the build has neither),
 * so text a player typed can never run as code, and with it the session
 * token kept in localStorage stays out of reach; inline styles stay allowed
 * (the splash's sheet, React's style attributes), as do data: images and
 * fonts (portraits, the fonts in the stylesheet), the game's socket and its
 * own service worker (apps/game/scripts/sw).
 * No page may frame the game.
 */
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss:; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
const SECURITY_HEADERS = Object.freeze({ 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'x-frame-options': 'DENY', 'content-security-policy': CSP });

// ---- the built game's files (DEC-055)
/** The text assets the build precompresses (apps/game/scripts/compress.mjs): served from their `.br` or `.gz` sibling when the client takes it. */
const PRECOMPRESSED = new Set(['.js', '.mjs', '.css', '.html', '.svg', '.json', '.txt', '.xml', '.webmanifest']);
/** Whether an Accept-Encoding header takes `name` (a listed token with a non-zero q, or `*`). */
export function acceptsEncoding(header, name) {
  let star = false;
  for (const part of String(header ?? '').split(',')) {
    const [token, ...params] = part.trim().split(';'); if (!token) continue;
    const q = params.map(p => p.trim()).find(p => p.startsWith('q='));
    const taken = q === undefined || Number(q.slice(2)) > 0;
    if (token.trim().toLowerCase() === name) return taken;
    if (token.trim() === '*') star = taken;
  }
  return star;
}
/** Whether an If-None-Match header names `etag` (weak comparison, `*` included). */
const matchesEtag = (header, etag) => String(header ?? '').split(',').some(t => { t = t.trim(); return t === '*' || t.replace(/^W\//, '') === etag.replace(/^W\//, ''); });
/**
 * Serve one file of the build. Vite names everything under /assets/ with a
 * content hash, so those are cached for a year and never revalidated
 * (`immutable`); the page and the other unhashed files carry a weak ETag and
 * `no-cache`, so a browser asks every time and gets a 304 while nothing
 * changed. A text asset goes out from its precompressed sibling (brotli
 * first, then gzip) when Accept-Encoding allows and the sibling is as new as
 * the file, with Vary so caches keep one copy per encoding.
 */
function serveFile(req, res, file, rel) {
  let st; try { st = statSync(file); } catch { st = null; }
  if (!st || !st.isFile()) {
    // never kept by a cache: after a deploy the edge would go on answering 404 for a file that now exists
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    res.end(rel === '/index.html' ? 'The game is not built yet: run `npm run build -w @politikart/game`.' : 'Not found');
    return;
  }
  const ext = extname(file).toLowerCase(), hashed = rel.startsWith('/assets/');
  const headers = { ...SECURITY_HEADERS, 'content-type': MIME[ext] ?? 'application/octet-stream', 'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache' };
  // behind a host's TLS proxy the browser is told to come back over HTTPS only
  if (req.headers['x-forwarded-proto'] === 'https') headers['strict-transport-security'] = 'max-age=31536000';
  let body = file, size = st.size, enc = null;
  if (PRECOMPRESSED.has(ext)) {
    headers.vary = 'Accept-Encoding';
    for (const [name, suffix] of [['br', '.br'], ['gzip', '.gz']]) {
      if (!acceptsEncoding(req.headers['accept-encoding'], name)) continue;
      let cs; try { cs = statSync(file + suffix); } catch { continue; }
      if (cs.isFile() && cs.mtimeMs >= st.mtimeMs) { body = file + suffix; size = cs.size; enc = name; break; }
    }
  }
  if (enc) headers['content-encoding'] = enc;
  headers.etag = 'W/"' + st.size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + (enc ? '-' + enc : '') + '"';
  if (matchesEtag(req.headers['if-none-match'], headers.etag)) {
    const { 'content-type': _ct, 'content-encoding': _ce, ...kept } = headers;
    res.writeHead(304, kept); res.end(); return;
  }
  headers['content-length'] = size;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') { res.end(); return; }
  // a file that vanishes or cannot be read mid-answer ends the response, never the process
  createReadStream(body).on('error', () => res.destroy()).pipe(res);
}

/**
 * Start a game server. `runRace(room, roster, io)` starts a race and returns
 * `{ input(playerId, msg), leave(playerId), stop() }`; io carries
 * `send(playerId, msg)`, `sendRaw(playerId, text)` (a message already
 * stringified, skipped for a backed-up socket), `broadcast(msg)` and
 * `done(results)`. `store` keeps
 * the accounts (store.js); without one they live in memory. `loginTries`
 * caps sign-ups and failed logins per address and minute (tests raise it).
 * `admin` is `{ user, hash }` (admin.js): run ensureAdmin() on the store
 * first; that name is reserved even without a hash.
 * Before listening it loads the admin's cast from the store and applies it to
 * CHARACTERS (roster.js), so lobbies and races name the AI as edited; an
 * invalid stored cast is logged and the default one used.
 * `rng` draws the Politibox and `now` is the clock of race rewards (the daily
 * bonus); tests inject both. `inputDelayMs` holds every race input back that
 * long before the race sees it (POLITIKART_TEST_DELAY_MS: the end-to-end
 * suite's stand-in for a distant server); 0, the default, hands it on at once.
 * `maxBuffered` is how much a socket may hold unsent and still get a
 * snapshot (MAX_BUFFERED; tests lower it).
 * Resolves to `{ port, close() }` once listening.
 * `holdMs`: how long a player's seat in a room is held after their socket
 * closes, for the same page to come back to it (0: not at all).
 */
export function startServer({ port = 0, host = '0.0.0.0', staticDir, runRace, store = openFileStore(null), loginTries, admin, rng = Math.random, now = Date.now, inputDelayMs = 0, maxBuffered = MAX_BUFFERED, maxRaces = MAX_RACES, maxConns = MAX_CONNS, maxConnsPerAddr = MAX_CONNS_PER_ADDR, holdMs = 0, soloMinS, trustProxy }) {
  const root = resolve(staticDir);
  const rooms = new Map();          // code -> Room
  const races = new Map();          // code -> race handle
  const raceSince = new Map();      // code -> when its race started
  const conns = new Map();          // id -> { ws, id, name, code, user }
  const online = new Map();         // user id -> Set of connections

  // A change of balance or inventory outside a race (a solo report, a purchase, a box, an admin grant): no gain to show.
  const tellProfile = user => { updateProfile(user).catch(e => console.error('profile not pushed:', e)); };
  const api = accountApi(store, { onProfile: tellProfile, onSoloRace: (user, race) => recordSolo(store, { user, race }).catch(e => console.error('solo race not counted:', e)), tries: loginTries, admin, now, trustProxy, soloMinS, game: () => cast.game() });   // the admin's reward multipliers (roster.js), read at each race
  const economy = economyApi(store, { profile: api.profile, onProfile: tellProfile, isAdmin: api.isAdmin, rng, now });
  const cast = rosterApi(store, { requireAdmin: api.requireAdmin });
  // The dashboard's window on the live server: sockets and rooms, and the levers on them.
  const live = {
    connections: () => [...conns.values()].map(c => ({ id: c.id, name: c.name, userId: c.user?.id ?? null, guest: !c.user, admin: !!c.user && api.isAdmin(c.user), room: c.code, addr: c.addr, forwarded: c.forwarded })),   // addr and forwarded: what TRUST_PROXY makes of the chain, for the admin to set it right
    rooms: () => [...rooms.values()].map(r => ({ ...r.view(), since: raceSince.get(r.code) ?? null, race: raceGrid(r.code) })),
    kick: id => { const c = conns.get(id); if (!c) return false; send(id, { t: 'error', msg: 'Connexion fermée par l’administrateur.' }); c.ws.close(); return true; },
    closeRoom: code => { const room = rooms.get(code); if (!room) return false; for (const p of [...room.players]) { const c = conns.get(p.id); send(p.id, { t: 'error', msg: 'Salle fermée par l’administrateur.' }); if (c) leaveRoom(c); } races.get(code)?.stop(); races.delete(code); rooms.delete(code); return true; },
    disconnectUser: (userId, msg) => { for (const c of [...(online.get(userId) ?? [])]) { send(c.id, { t: 'error', msg }); c.ws.close(); } },
    command: (code, cmd) => godCommand(code, cmd, null),
    notify: (userId, msg) => toUser(userId, { t: 'notice', msg }),
  };
  // A race in progress is listed with its grid, so the dashboard can name its karts.
  const raceGrid = code => races.get(code)?.grid?.map((g, slot) => ({ slot, name: g.name, charId: g.charId, isAI: g.isAI, god: g.god === true })) ?? null;
  const isAdminConn = c => !!c?.user && api.isAdmin(c.user);
  const dashboard = dashboardApi(store, { requireAdmin: api.requireAdmin, live, onProfile: tellProfile, isAdmin: api.isAdmin, startedAt: Date.now() });

  const http = createServer((req, res) => {
    // nothing a request does may take the process down: a failure here answers 500, or drops the socket
    handleRequest(req, res).catch(e => { console.error('request failed:', e); if (!res.headersSent) res.writeHead(500); res.end(); });
  });
  async function handleRequest(req, res) {
    // a target no URL can be made of (`//`, a bare `http://`) is a bad request, not an exception
    let url; try { url = new URL(req.url ?? '/', 'http://x'); } catch { res.writeHead(400).end(); return; }
    if (url.pathname === '/api/kr') {
      // Readable from any origin: the GitHub Pages build probes a remote server.
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
      res.end(JSON.stringify({ kr: 'server', protocol: PROTOCOL, rooms: rooms.size, accounts: store.kind }));
      return;
    }
    if (url.pathname.startsWith('/api/') && (await api(req, res, url.pathname) || await economy(req, res, url.pathname) || await cast(req, res, url.pathname) || await dashboard(req, res, url.pathname))) return;
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    let rel; try { rel = decodeURIComponent(url.pathname); } catch { res.writeHead(400).end(); return; }
    if (rel.endsWith('/')) rel += 'index.html';
    const file = normalize(join(root, rel));
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    // a source map is the whole source, admin screens included: never served, even if a build left one there
    if (rel.endsWith('.map')) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }).end('Not found'); return; }
    serveFile(req, res, file, rel);
  }

  // A proxy in front (cloudflared, Caddy) keeps its connections to this server open for 90 s and reuses them: with
  // Node's 5 s the server closed one just as a POST was being written on it, and the player got a 502.
  http.keepAliveTimeout = 95_000; http.headersTimeout = 100_000;

  const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: 16 * 1024 });
  wss.on('error', e => console.error('socket server error:', e));

  // A socket that reads nothing while it makes the server write (pings echoed, a room's traffic) is closed once
  // SEND_LIMIT waits for it: its queue would otherwise grow until the process runs out of memory.
  const send = (id, msg) => {
    const c = conns.get(id); if (!c || c.ws.readyState !== 1) return;
    if (c.ws.bufferedAmount > SEND_LIMIT) { c.ws.terminate(); return; }
    c.ws.send(JSON.stringify(msg));
  };
  // A message already stringified (a race snapshot, race.js), skipped for a socket that has not drained what it was sent.
  // A tab in the background draws nothing: it gets one snapshot in HIDDEN_EVERY (two a second), enough for its HUD
  // to be right when the player comes back, instead of the whole stream for the rest of the race.
  const sendRaw = (id, text) => {
    const c = conns.get(id); if (!c || c.ws.readyState !== 1 || c.ws.bufferedAmount > maxBuffered) return;
    if (c.hidden && (c.skipped = ((c.skipped ?? 0) + 1) % HIDDEN_EVERY) !== 0) return;
    c.ws.send(text);
  };
  const toRoom = (room, msg) => { for (const p of room.players) send(p.id, msg); };
  const showRoom = room => toRoom(room, { t: 'room', room: room.view() });
  const fail = (id, msg) => send(id, { t: 'error', msg });
  const notice = (id, msg) => send(id, { t: 'notice', msg });
  const toUser = (userId, msg) => { for (const c of online.get(userId) ?? []) send(c.id, msg); };

  // ---- presence and friends
  /** Where a user is, as their friends see it: the room code of one of their connections, if any. */
  const whereIs = userId => { for (const c of online.get(userId) ?? []) if (c.code) return c.code; return null; };

  /** Send `userId` their friend list: friends, requests both ways, who is online and in which room. */
  async function pushFriends(userId) {
    if (!online.has(userId)) return;
    const links = await store.links(userId);
    const list = links.map(l => ({ id: l.id, name: l.name, level: levelFromXp(l.xp).level, status: l.status, online: l.status === 'friend' && online.has(l.id), room: l.status === 'friend' ? whereIs(l.id) : null }));
    toUser(userId, { t: 'friends', list });
  }
  /** Refresh the lists of everyone linked to `userId` (they came online, went offline, changed room). */
  async function pushToFriendsOf(userId) {
    for (const l of await store.links(userId)) if (online.has(l.id)) await pushFriends(l.id);
  }

  /** Tie connection c to an account (or to none: a guest). */
  async function setUser(c, user) {
    const before = c.user?.id ?? null;
    if (before && before !== user?.id) { const set = online.get(before); set?.delete(c); if (set && !set.size) online.delete(before); await pushToFriendsOf(before); }
    c.user = user;
    if (user) {
      c.name = user.name;
      if (!online.has(user.id)) online.set(user.id, new Set());
      online.get(user.id).add(c);
      if (before !== user.id) { await pushFriends(user.id); await pushToFriendsOf(user.id); }
    }
  }

  /**
   * An account changed (experience, coins, inventory, stats): tell its
   * connections what it gained, if anything, and let it drive and wear what it
   * owns now. `gained` stays the experience, a number, as before the economy.
   */
  async function updateProfile(user, gain = null) {
    const profile = await api.profile(user);
    const msg = { t: 'profile', profile, gained: gain?.xp ?? 0, coins: gain?.coins ?? 0, bonus: bonusOf(gain) };
    for (const c of online.get(user.id) ?? []) {
      c.user = user; send(c.id, msg);
      const room = c.code && rooms.get(c.code); if (room) { room.setProfile(c.id, { level: profile.level, owned: profile.owned }); showRoom(room); }
    }
  }
  /** Who a connection is for the lobby: its account, level and inventory, or a guest who owns the commons. */
  const whoOf = async c => (c.user ? { userId: c.user.id, level: levelFromXp(c.user.xp).level, owned: await api.ownedOf(c.user) } : { owned: emptyOwned() });

  // ---- rooms
  function leaveRoom(c) {
    const room = c.code && rooms.get(c.code); c.code = null;
    if (c.user) pushToFriendsOf(c.user.id).catch(console.error);
    if (!room) return;
    room.leave(c.id);
    races.get(room.code)?.leave(c.id);
    if (room.empty) { races.get(room.code)?.stop(); races.delete(room.code); rooms.delete(room.code); return; }
    showRoom(room);
  }

  /** Seat c in room; `who` is whoOf(c), read before anything changed so nothing awaits in between. */
  function enter(c, room, who) {
    const r = room.join(c.id, c.name, who, c.style);
    if (typeof r === 'string') return fail(c.id, r);
    c.code = room.code; showRoom(room);
    if (c.user) pushToFriendsOf(c.user.id).catch(console.error);
  }

  /**
   * Pay each account in the race (experience, politicoins, stats: economy.js
   * settleRace), once the results are out. A god earns nothing. `trackIdx`
   * is the circuit the race ran on.
   */
  async function award(roster, results, trackIdx, code) {
    const first = results.teams?.[0];
    const trackId = TRACKS[trackIdx]?.id ?? null;
    // A room with one human in it is a solo race played on the server: it is paid as one (the day's solo caps apply,
    // no team bonus for a team with no opponent). Paid as a team race, it was a way round every cap.
    const alone = (results.ranking ?? []).filter(r => !r.isAI && !r.god).length <= 1;
    for (const r of results.ranking ?? []) {
      const slot = roster[r.slot]; const c = slot?.playerId && conns.get(slot.playerId);
      // a driver who left the room, or who was away when their kart crossed the line (race-worker.js `afk`), is not
      // paid for what the AI drove in their kart
      if (!c || !c.user || c.code !== code || r.isAI || r.god || slot.god || r.afk) continue;
      const settled = await settleRace(store, c.user, {
        rank: r.rank, field: results.ranking.length, finished: r.finished, teamWon: !alone && !!first && first.points > 0 && first.team === r.team,
        trackId, bestLap: r.bestLap, time: r.time, charId: slot.charId, solo: alone, pickups: r.pickups ?? 0, goals: r.goals ?? 0,
      }, { now: now(), game: cast.game() });
      if (settled) await updateProfile(settled.after, settled.gain);
    }
  }

  /** Start the room's race. `force` (the admin) skips the host and readiness checks. */
  function start(c, room, force = false) {
    if (force) { if (room.phase !== 'lobby') return c && fail(c.id, 'La course a déjà commencé.'); }
    else { const why = room.cannotStart(c.id); if (why) return fail(c.id, why); }
    if (draining) return c && fail(c.id, 'Le serveur redémarre : réessayez dans une minute.');
    if (races.size >= maxRaces) return c && fail(c.id, 'Le serveur est plein : réessayez dans quelques minutes.');
    room.phase = 'race';
    const roster = room.roster(), trackIdx = room.trackIdx;
    const io = {
      send, sendRaw, broadcast: msg => toRoom(room, msg),
      done: results => {
        races.delete(room.code); raceSince.delete(room.code); room.endRace(); toRoom(room, { t: 'results', ...results }); showRoom(room);
        if (!results.error) award(roster, results, trackIdx, room.code).catch(e => console.error('race not paid:', e));
        recordRace(store, { room, roster, results, drivers, startedAt, trackIdx }).catch(e => console.error('race not counted:', e));
      },
    };
    // the accounts on the grid, read now: a player who leaves mid-race is still named in the race's record
    const drivers = roster.map(slot => (slot.playerId && conns.get(slot.playerId)?.user?.id) || null), startedAt = Date.now();
    try { races.set(room.code, runRace(room, roster, io)); raceSince.set(room.code, startedAt); }
    catch (e) { room.endRace(); if (c) fail(c.id, 'Impossible de lancer la course.'); console.error(e); }
    showRoom(room);
  }

  /** Seat the admin's connection `c`, already a god in `room`, in the race running there, if one is. */
  function enterRace(c, room) {
    const race = races.get(room.code); const p = room.player(c.id);
    if (race?.addGod && p) race.addGod(c.id, { charId: p.charId, name: p.name, style: p.style });
  }

  /**
   * The admin's absolute power over room `code` (DEC-031). Lobby commands run
   * here: start (forced), track, kick, team, char. Every other command goes
   * to the room's race (godcmd.js), as `actor`'s kart when the admin drives
   * one. Resolves to { ok, text }. The caller has checked it is the admin.
   */
  async function godCommand(code, cmd, actor) {
    const room = rooms.get(String(code ?? '').toUpperCase().trim());
    if (!room) return { ok: false, text: 'Aucune salle avec ce code.' };
    if (!cmd || typeof cmd !== 'object' || typeof cmd.cmd !== 'string') return { ok: false, text: 'Commande inconnue.' };
    const done = (e, text) => { if (e) return { ok: false, text: e }; showRoom(room); return { ok: true, text }; };
    switch (cmd.cmd) {
      case 'start':
        if (room.phase !== 'lobby') return { ok: false, text: 'La course a déjà commencé.' };
        start(null, room, true);
        return races.has(room.code) ? { ok: true, text: 'Course lancée.' } : { ok: false, text: 'Impossible de lancer la course.' };
      case 'track': return done(room.forceTrack(cmd.trackIdx), 'Circuit changé.');
      case 'team': return done(room.force(cmd.id, { team: cmd.team }), 'Équipe changée.');
      case 'char': return done(room.force(cmd.id, { charId: cmd.charId }), 'Candidat changé.');
      case 'kick': {
        const p = typeof cmd.id === 'string' ? room.player(cmd.id) : null; const victim = p && conns.get(p.id);
        if (!p) return { ok: false, text: 'Joueur inconnu.' };
        // the empty room first: a room message clears the client's error line, which then says why
        if (victim) { leaveRoom(victim); send(victim.id, { t: 'room', room: null }); send(victim.id, { t: 'error', msg: 'Exclu·e de la salle par l’administrateur.' }); }
        else { room.leave(p.id); races.get(room.code)?.leave(p.id); showRoom(room); }
        return { ok: true, text: p.name + ' est exclu·e.' };
      }
    }
    const race = races.get(room.code);
    if (!race?.god) return { ok: false, text: 'Aucune course en cours dans cette salle.' };
    return race.god(cmd, actor?.id);
  }

  /** An account sits in one room at a time: entering one from another tab leaves the room the first tab was in, so one account cannot hold rooms (and their races) open by the dozen. */
  const oneRoom = c => {
    for (const o of (c.user && online.get(c.user.id)) || []) {
      if (o === c || !o.code) continue;
      leaveRoom(o); send(o.id, { t: 'room', room: null }); fail(o.id, 'Vous avez rejoint une salle depuis un autre onglet.');
    }
  };

  const handlers = {
    hello: async (c, m) => {
      // A page built for another protocol (a tab that outlived a deploy; pages older than protocol 4 send none):
      // it may sit in no room, where it would understand nothing it is sent. Every version shows this error.
      c.stale = m.protocol !== PROTOCOL;
      if (c.stale) { if (c.code) { leaveRoom(c); send(c.id, { t: 'room', room: null }); } fail(c.id, STALE); }
      const user = typeof m.token === 'string' && m.token ? await store.sessionUser(m.token) : null;
      // back after a lost socket: the seat held for it (the same account, or the same guest), if it still is
      const old = typeof m.resume === 'string' ? heldBy.get(m.resume) : null;
      const resumed = !!old && old !== c && !c.stale && !c.code && (old.user?.id ?? null) === (user?.id ?? null);
      if (resumed) adopt(c, old);
      else if (!user) c.name = typeof m.name === 'string' ? cleanName(m.name) : c.name;
      else store.touchSeen(user.id).catch(console.error);
      // a connection that changes who it is leaves its room first: the seat was the other identity's, and one
      // account holds one room (oneRoom), which a hello without a token must not get around
      if (c.code && (c.user?.id ?? null) !== (user?.id ?? null)) { leaveRoom(c); send(c.id, { t: 'room', room: null }); }
      await setUser(c, user);
      send(c.id, { t: 'welcome', id: c.id, protocol: PROTOCOL, resume: c.resume, ...(resumed ? { resumed: true } : {}), profile: user ? await api.profile(user) : null });
      if (resumed) { const room = c.code && rooms.get(c.code); send(c.id, { t: 'room', room: room ? room.view() : null }); if (room) races.get(room.code)?.back?.(c.id); }
      // a gift delivered while that profile was built (gifts.js) is announced once, here
      const gift = user && api.giftNotice(user.id); if (gift) notice(c.id, gift);
    },
    vis: (c, m) => { c.hidden = m.hidden === true; },
    create: async (c, m) => {
      if (c.stale) return fail(c.id, STALE);
      if (!c.user) return fail(c.id, 'Connectez-vous pour créer une salle. Les invité·es peuvent en rejoindre une.');
      const who = await whoOf(c);
      oneRoom(c);
      c.style = m.style; leaveRoom(c); const room = new Room(newCode(new Set(rooms.keys()))); rooms.set(room.code, room); enter(c, room, who);
    },
    join: async (c, m) => {
      if (c.stale) return fail(c.id, STALE);
      const who = await whoOf(c);
      const room = rooms.get(String(m.code ?? '').toUpperCase().trim()); if (!room) return fail(c.id, 'Aucune salle avec ce code.');
      oneRoom(c);
      c.style = m.style; if (c.code !== room.code) { leaveRoom(c); enter(c, room, who); }
    },
    // The admin enters a room as a god (DEC-030): outside the six, in any phase, on no team; mid-race, straight into the race (DEC-031).
    godJoin: async (c, m) => {
      if (!isAdminConn(c)) return fail(c.id, 'Réservé à l’administrateur.');
      const who = await whoOf(c);
      const room = rooms.get(String(m.code ?? '').toUpperCase().trim()); if (!room) return fail(c.id, 'Aucune salle avec ce code.');
      c.style = m.style;
      if (c.code === room.code) { showRoom(room); return enterRace(c, room); }
      leaveRoom(c);
      const avoid = races.get(room.code)?.grid?.map(g => g.charId) ?? [];
      const r = room.joinGod(c.id, c.name, who, c.style, avoid);
      if (typeof r === 'string') return fail(c.id, r);
      c.code = room.code; showRoom(room);
      const racing = room.phase === 'race';
      for (const p of room.players) if (p.id !== c.id) notice(p.id, c.name + (racing ? ' entre dans la course en dieu.' : ' entre dans la salle en dieu.'));
      enterRace(c, room);
      pushToFriendsOf(c.user.id).catch(console.error);
    },
    // The admin changes any room at will (DEC-031): its own room by default, any other by code.
    god: async (c, m) => {
      if (!isAdminConn(c)) return fail(c.id, 'Réservé à l’administrateur.');
      const r = await godCommand(m.code ?? c.code, m.cmd, c);
      (r.ok ? notice : fail)(c.id, r.text);
    },
    // the style is filtered by what the player owns, as the lobby last heard it (join, or a profile change since)
    set: (c, m) => { const room = rooms.get(c.code); if (!room) return; const e = room.set(c.id, { team: m.team, charId: m.charId, ready: m.ready, style: m.style }); if (e) fail(c.id, e); showRoom(room); },
    // the admin picks the circuit and starts, host or not, ready or not (DEC-031)
    track: (c, m) => { const room = rooms.get(c.code); if (!room) return; const e = isAdminConn(c) ? room.forceTrack(m.trackIdx) : room.setTrack(c.id, m.trackIdx); if (e) fail(c.id, e); showRoom(room); },
    start: c => { const room = rooms.get(c.code); if (room) start(c, room, isAdminConn(c)); },
    leave: c => leaveRoom(c),

    // ---- friends (accounts only)
    friends: async c => { if (c.user) await pushFriends(c.user.id); },
    friendAdd: async (c, m) => {
      if (!c.user) return fail(c.id, 'Connectez-vous pour ajouter des ami·es.');
      const other = typeof m.name === 'string' ? await store.userByName(m.name.trim()) : null;
      if (!other) return fail(c.id, 'Aucun compte à ce nom.');
      if (other.id === c.user.id) return fail(c.id, 'Vous êtes déjà votre meilleur·e ami·e.');
      const r = await store.requestFriend(c.user.id, other.id);
      notice(c.id, r === 'accepted' ? 'Vous êtes maintenant ami·es avec ' + other.name + ' !' : r === 'already' ? other.name + ' est déjà dans votre liste.' : 'Demande envoyée à ' + other.name + '.');
      await pushFriends(c.user.id); await pushFriends(other.id);
    },
    friendAccept: async (c, m) => {
      if (!c.user || typeof m.id !== 'string') return;
      if (await store.acceptFriend(c.user.id, m.id)) { await pushFriends(c.user.id); await pushFriends(m.id); }
    },
    friendRemove: async (c, m) => {
      if (!c.user || typeof m.id !== 'string') return;
      await store.removeFriend(c.user.id, m.id); await pushFriends(c.user.id); await pushFriends(m.id);
    },
    invite: async (c, m) => {
      if (!c.user) return fail(c.id, 'Connectez-vous pour inviter des ami·es.');
      const room = c.code && rooms.get(c.code); if (!room) return fail(c.id, 'Créez ou rejoignez d’abord une salle.');
      const link = (await store.links(c.user.id)).find(l => l.id === m.id && l.status === 'friend');
      if (!link) return fail(c.id, 'Vous ne pouvez inviter que vos ami·es.');
      if (!online.has(link.id)) return fail(c.id, link.name + ' n’est pas en ligne.');
      toUser(link.id, { t: 'invite', from: { id: c.user.id, name: c.user.name }, code: room.code });
      notice(c.id, 'Invitation envoyée à ' + link.name + '.');
    },
  };

  // ---- the race's own traffic, outside the queue
  const toRace = (c, m) => { races.get(c.code)?.input(c.id, m); };
  const fast = {
    input: inputDelayMs > 0 ? (c, m) => { setTimeout(() => toRace(c, m), inputDelayMs); } : toRace,
    // only two numbers are echoed: a ping cannot make the server send back kilobytes of its own choosing
    ping: (c, m) => send(c.id, { t: 'pong', n: Number.isFinite(m.n) ? m.n : 0, at: Number.isFinite(m.at) ? m.at : 0 }),
  };

  const perAddr = new Map();        // address key -> open sockets
  const heldBy = new Map();         // resume token -> the closed connection whose seat is held
  let draining = false;             // stopping: no new socket, no new race, the races under way finish
  wss.on('connection', (ws, req) => {
    const from = clientAddress(req, trustProxy), fromKey = addressKey(from);
    if (draining || conns.size >= maxConns || (perAddr.get(fromKey) ?? 0) >= maxConnsPerAddr) { ws.close(1013, draining ? 'server restarting' : 'server full'); return; }
    perAddr.set(fromKey, (perAddr.get(fromKey) ?? 0) + 1);
    const c = { ws, id: randomUUID(), resume: randomUUID(), held: null, gone: false, name: '', code: null, alive: true, missed: 0, user: null, queue: Promise.resolve(), addr: from, forwarded: String(req.headers['x-forwarded-for'] || '').slice(0, 200), fast: { n: 0, at: 0 }, slow: { n: 0, at: 0 } };
    conns.set(c.id, c);
    /** Count one message against a window of `ms`; false once the connection has sent more than `max` in it. */
    const within = (w, max, ms) => { const t = Date.now(); if (t - w.at > ms) { w.at = t; w.n = 0; } return ++w.n <= max; };
    // ws reports a frame over maxPayload, a bad UTF-8 text or a broken socket as 'error': unheard, it would be an
    // uncaught exception and end the process for everyone
    ws.on('error', () => ws.terminate());
    ws.on('pong', () => { c.alive = true; });
    ws.on('message', raw => {
      let m; try { m = JSON.parse(String(raw)); } catch { return; }
      const isFast = !!m && (m.t === 'input' || m.t === 'ping');
      if (!(isFast ? within(c.fast, FAST_PER_S, 1000) : within(c.slow, SLOW_PER_10S, 10_000))) { ws.close(1008, 'too many messages'); return; }
      if (isFast) { try { fast[m.t](c, m); } catch (e) { console.error('message ' + m.t + ' failed:', e); } return; }
      const h = m && typeof m.t === 'string' && Object.hasOwn(handlers, m.t) ? handlers[m.t] : null;
      // One message at a time per connection: hello may wait on the store, and what follows it must see its outcome.
      if (h) c.queue = c.queue.then(() => h(c, m)).catch(e => console.error('message ' + m.t + ' failed:', e));
    });
    ws.on('close', () => {
      const left = (perAddr.get(fromKey) ?? 1) - 1; if (left > 0) perAddr.set(fromKey, left); else perAddr.delete(fromKey);
      if (c.gone) return;                                             // its seat went to the socket that resumed it (adopt)
      // In a room, the seat is held for a moment: a proxy that resets the socket (Cloudflare does at each of its
      // releases, cloudflared at each restart) must not end the player's race. The AI drives meanwhile.
      if (c.code && !draining && holdMs > 0) {
        heldBy.set(c.resume, c); c.held = setTimeout(() => drop(c), holdMs); c.held.unref?.();
        races.get(c.code)?.away?.(c.id);
        return;
      }
      drop(c);
    });
  });

  /** The connection is over for good: out of its room, offline for its friends. */
  function drop(c) {
    if (c.gone) return;
    clearTimeout(c.held); c.held = null; heldBy.delete(c.resume);
    leaveRoom(c); conns.delete(c.id);
    c.queue = c.queue.then(() => setUser(c, null)).catch(console.error);
  }

  /**
   * A new socket takes over the seat a closed one left held: the same player id, so the room, the race and the
   * payout go on as if the socket had never closed. `old` is gone from here on.
   */
  function adopt(c, old) {
    clearTimeout(old.held); old.held = null; old.gone = true; heldBy.delete(old.resume);
    if (old.user) online.get(old.user.id)?.delete(old);
    conns.delete(c.id);
    c.id = old.id; c.code = old.code; c.style = old.style; c.user = old.user; c.name = old.name; c.hidden = false;
    old.code = null;
    conns.set(c.id, c);
  }

  // Hosts behind proxies drop idle sockets; a ping every 15 s also reaps dead clients.
  // A client building a circuit can leave its socket unread for a while (a slow phone, half a minute): it is given
  // BEATS_MISSED pings in a row before it is counted dead, so a race does not open on players already dropped.
  const BEATS_MISSED = 4;
  const beat = setInterval(() => { for (const c of conns.values()) { if (c.held) continue; if (!c.alive && ++c.missed >= BEATS_MISSED) { c.ws.terminate(); continue; } if (c.alive) c.missed = 0; c.alive = false; c.ws.ping(); } }, 15_000);
  beat.unref();

  return cast.load().then(() => new Promise((ok, ko) => {
    http.once('error', ko);
    http.listen(port, host, () => ok({
      port: http.address().port,
      rooms,
      live,
      /**
       * Stop. With `drainMs`, the races under way are first left to finish and be paid, for that long at most:
       * no new socket and no new race meanwhile. Then every socket is closed with 1012 (« service restart »).
       */
      close: async ({ drainMs = 0 } = {}) => {
        draining = true;
        const until = Date.now() + drainMs;
        while (races.size && Date.now() < until) await new Promise(wait => setTimeout(wait, 250));
        clearInterval(beat);
        for (const r of races.values()) r.stop();
        for (const c of conns.values()) c.ws.close(1012, 'server restarting');
        await new Promise(wait => setTimeout(wait, 50));                    // the close frames leave before the sockets go
        for (const c of conns.values()) c.ws.terminate();
        wss.close(); http.closeIdleConnections?.();
        await new Promise(done => http.close(() => done()));
      },
    }));
  }));
}
