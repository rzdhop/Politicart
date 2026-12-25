// The admin's dashboard: statistics, the accounts, what is live right now,
// and the levers to act on them (DEC-030).
//
// All over HTTP, every route for the admin's Bearer session only. The answer
// to anyone else is 401 with one sentence, so the routes say nothing about
// who is admin. CORS is open like the rest of the API: the admin uses the
// dashboard from the GitHub Pages build too.
//
//   GET  /api/admin/stats              -> { accounts, live, races, top }
//   GET  /api/admin/users?q=<text>&filter=<online|room|banned|new>&sort=<recent|seen|xp|coins>
//                                      -> { users: [...], total }   200 at most; `total` counts the matches
//   GET  /api/admin/user?id=<id>       -> { user, owned, stats, races }  one account in full: its inventory,
//        its stats (economy.js) and the remembered team races it drove
//   GET  /api/admin/race?id=<id>       -> { race }  one remembered race with its whole ranking
//   POST /api/admin/grant              {id, kind, item} -> { user, owned }  gives a candidate, a part or a trail
//        (kind 'char' | 'part' | 'trail'; a part's item is its 'category:value' key); idempotent
//   POST /api/admin/revoke             {id, kind, item} -> { user, owned }  takes it back
//   POST /api/admin/xp                 {id, amount}   -> { user }  grants 0 to 100 000 experience
//   GET  /api/admin/live               -> { connections, rooms }
//   POST /api/admin/users/ban          {id, reason?}  -> { user }  closes the account's sessions and sockets
//   POST /api/admin/users/unban        {id}           -> { user }
//   POST /api/admin/users/logout       {id}           -> {}  closes the account's sessions and sockets, no ban
//   POST /api/admin/coins              {id, amount}   -> { user: {id, name, coins} }  grants up to 100 000
//        politicoins, or takes back as many with a negative amount (never below zero); the account's
//        sockets see the new balance at once
//   POST /api/admin/rooms/close        {code}         -> {}  ends the race if one runs, empties the room
//   POST /api/admin/connections/kick   {id}           -> {}  closes one socket
//   POST /api/admin/rooms/command      {code, cmd}    -> { text }  any lobby or race command (DEC-031):
//        start, track, kick, team, char here; stun, slow, boost, give, fire, cast,
//        hazard, front, back, swap, lap, laps, god, finish in the race (godcmd.js)
//
// The race counters live in the store's 'stats' document, written once per
// race from recordRace() and recordSolo(), one write at a time: beside the
// totals, the last RECENT_MAX team races with their rankings, and one line
// per UTC day (races, solo races, the accounts that drove) for DAYS_MAX days.
// Everything else is computed on request from the store and from `live`, the
// server's view of its sockets and rooms (server.js hands it in):
//
//   live.connections()  -> [{ id, name, userId, guest, admin, room }]
//   live.rooms()        -> [{ code, host, phase, trackIdx, since, players: [...] }]
//   live.kick(connId)   -> closes that socket
//   live.closeRoom(code)
//   live.disconnectUser(userId, msg)  -> closes every socket of that account
//   live.command(code, cmd)  -> Promise<{ ok, text }>
//   live.notify(userId, msg) -> a sentence shown to every socket of that account

import { randomUUID } from 'node:crypto';

import { cleanOwned, EVERYTHING, GRADE_LABEL, gradeOf } from '../../game/src/engine/catalog.js';
import { CHARACTERS } from '../../game/src/engine/data.js';
import { levelFromXp } from '../../game/src/engine/progress.js';
import { nameKey } from './store.js';
import { readJsonBody } from './body.js';
import { normaliseStats as accountStats, ownedOf, utcDay } from './economy.js';

/** The store document the race counters live in. */
export const DOC = 'stats';
/** How many finished races the dashboard remembers in detail. */
export const RECENT_MAX = 100;
/** How many days of activity it remembers, and how many accounts it names per day. */
export const DAYS_MAX = 60;
const DAY_USERS_MAX = 500;
const USERS_MAX = 200;
const BODY_MAX = 4096;
/** The most politicoins, or experience, one grant gives. */
const COINS_MAX = 100_000;
const DAY_MS = 24 * 3600 * 1000;
/** The inventory list of each kind of item the admin gives, and what a player reads it as. */
const KINDS = Object.freeze({ char: 'chars', part: 'parts', trail: 'trails' });
const KIND_LABEL = Object.freeze({ char: 'le candidat', part: 'la pièce', trail: 'la traînée' });

export const emptyStats = () => ({ races: 0, finished: 0, solo: 0, byTrack: {}, recent: [], days: {} });

const clean = v => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 120) : '');

/** A stored stats document, repaired field by field: an old or damaged one never breaks the dashboard. */
function normaliseStats(s) {
  const out = emptyStats();
  if (!s || typeof s !== 'object') return out;
  for (const k of ['races', 'finished', 'solo']) if (Number.isInteger(s[k]) && s[k] >= 0) out[k] = s[k];
  if (s.byTrack && typeof s.byTrack === 'object') for (const [k, v] of Object.entries(s.byTrack)) if (Number.isInteger(v)) out.byTrack[k] = v;
  if (Array.isArray(s.recent)) out.recent = s.recent.filter(r => r && typeof r === 'object').slice(0, RECENT_MAX);
  if (s.days && typeof s.days === 'object') {
    for (const day of Object.keys(s.days).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().slice(-DAYS_MAX)) {
      const d = s.days[day]; if (!d || typeof d !== 'object') continue;
      out.days[day] = { races: Number.isInteger(d.races) && d.races >= 0 ? d.races : 0, solo: Number.isInteger(d.solo) && d.solo >= 0 ? d.solo : 0, users: Array.isArray(d.users) ? d.users.filter(u => typeof u === 'string').slice(0, DAY_USERS_MAX) : [] };
    }
  }
  return out;
}

// The document lives in memory and is written a few seconds after it last changed (FLUSH_MS), once for all the
// races that ended meanwhile. Written whole at every race, solo ones included, it weighed up to 1.5 MB each time:
// megabytes to the database per race, and its serialisation on the thread that answers everyone.
// One server process owns the document; a crash loses at most FLUSH_MS of counters, never an account.
const FLUSH_MS = 15_000;
const held = new WeakMap();        // store -> { doc: Promise<stats>, dirty, timer }
function holderOf(store) {
  let h = held.get(store);
  if (!h) { h = { doc: Promise.resolve(store.getDoc(DOC)).then(normaliseStats), dirty: false, timer: null }; held.set(store, h); }
  return h;
}
/** The stats as they stand, changes not yet written included. */
export const statsOf = store => holderOf(store).doc;
/** Write the stats now if they changed since the last write (a stop, a test). */
export async function flushStats(store) {
  const h = held.get(store); if (!h) return;
  if (h.timer) { clearTimeout(h.timer); h.timer = null; }
  if (!h.dirty) return;
  h.dirty = false;
  try { await store.putDoc(DOC, await h.doc); }
  catch (e) { h.dirty = true; throw e; }
}
async function change(store, edit) {
  const h = holderOf(store);
  edit(await h.doc);               // nothing is awaited between the read and the edit: two races that end together are both counted
  h.dirty = true;
  if (!h.timer) { h.timer = setTimeout(() => { h.timer = null; flushStats(store).catch(e => console.error('stats not written:', e.message)); }, FLUSH_MS); h.timer.unref?.(); }
}

/** The line of `at`'s UTC day in `s.days`, created on demand; the oldest days fall off. */
function dayOf(s, at) {
  const day = utcDay(at);
  s.days[day] ??= { races: 0, solo: 0, users: [] };
  for (const old of Object.keys(s.days).sort().slice(0, -DAYS_MAX)) delete s.days[old];
  return s.days[day];
}
const sawUser = (day, id) => { if (id && !day.users.includes(id) && day.users.length < DAY_USERS_MAX) day.users.push(id); };
const secondsOrNull = v => (Number.isFinite(v) && v >= 0 ? Math.round(v * 1000) / 1000 : null);

/**
 * Note a finished team race: which circuit, how long, who won, and the whole
 * ranking. `results` is what the race worker reported; `drivers` names the
 * account of each grid slot (null for an AI or a guest), read at the start;
 * `startedAt` is when it started.
 */
export function recordRace(store, { room, roster, results, drivers = [], startedAt = null, trackIdx = room.trackIdx, now = Date.now() }) {
  return change(store, s => {
    s.races++;
    if (!results.error) s.finished++;
    s.byTrack[trackIdx] = (s.byTrack[trackIdx] ?? 0) + 1;
    const winner = results.ranking?.[0];
    const ranking = (results.ranking ?? []).slice(0, 16).map(r => ({
      rank: r.rank, slot: r.slot, name: clean(r.name), charId: clean(r.charId), team: r.team ?? null, isAI: !!r.isAI, god: !!r.god,
      finished: !!r.finished, time: secondsOrNull(r.time), bestLap: secondsOrNull(r.bestLap), pickups: Number.isInteger(r.pickups) ? r.pickups : 0,
      userId: drivers[r.slot] ?? null,
    }));
    s.recent.unshift({
      id: randomUUID(), at: now, code: room.code, trackIdx, duration: startedAt ? Math.max(0, Math.round((now - startedAt) / 1000)) : null,
      humans: roster.filter(r => !r.isAI && !r.god).length, gods: roster.filter(r => r.god).length,
      winner: winner ? winner.name : null, teams: (results.teams ?? []).map(t => ({ team: t.team, points: t.points })),
      error: results.error ? true : undefined, ranking,
    });
    s.recent = s.recent.slice(0, RECENT_MAX);
    const day = dayOf(s, now); day.races++;
    for (const id of drivers) sawUser(day, id);
  });
}

/** Count a solo race an account reported. */
export function recordSolo(store, { user = null, now = Date.now() } = {}) {
  return change(store, s => { s.solo++; const day = dayOf(s, now); day.solo++; sawUser(day, user?.id); });
}

/** A remembered race as a list shows it: no ranking, the humans' names and accounts instead. */
const summary = r => {
  const { ranking = [], ...rest } = r;
  const humans = ranking.filter(k => !k.isAI && !k.god);
  return { ...rest, players: humans.map(k => k.name), userIds: humans.map(k => k.userId).filter(Boolean) };
};

/**
 * The dashboard routes on `store`. `requireAdmin(req)` resolves to the admin's
 * user for an admin session, else null (accounts.js); `live` is described
 * above; `onProfile(user)` is told of an account whose balance the admin
 * changed. Returns `handle(req, res, path)`, which answers and returns true
 * for the routes above, false for any other path.
 */
export function dashboardApi(store, { requireAdmin, live, onProfile = () => {}, isAdmin = () => false, startedAt = Date.now(), log = console }) {
  const reply = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*', ...headers });
    res.end(JSON.stringify(body));
  };

  /** A user as the dashboard lists it: level, politicoins, presence and room added, never the hash. */
  const describe = (u, conns) => {
    const mine = conns.filter(c => c.userId === u.id);
    return { id: u.id, name: u.name, xp: u.xp, level: levelFromXp(u.xp).level, coins: u.coins ?? 0, created: u.created, seen: u.seen ?? null, banned: u.banned ?? null, online: mine.length > 0, room: mine.find(c => c.room)?.room ?? null };
  };

  const body = async req => { const b = await readJsonBody(req, BODY_MAX); return b.ok && b.value && typeof b.value === 'object' ? b.value : null; };
  const id = v => (typeof v === 'string' && v.length <= 64 ? v : null);

  /** What a player reads an item as: the candidate's name, or the item's id with its grade. */
  const itemName = (kind, item) => (kind === 'char' ? CHARACTERS.find(c => c.id === item)?.name ?? item : item) + ' (' + GRADE_LABEL[gradeOf({ kind, id: item })] + ')';

  /** Give (`give`) or take back one catalogue item: {id, kind, item}. The admin's own inventory is the whole catalogue and never changes. */
  async function inventory(req, res, give) {
    const b = await body(req); const uid = b && id(b.id); if (!uid) return reply(res, 400, { error: 'Compte manquant.' });
    const list = Object.hasOwn(KINDS, b.kind) ? KINDS[b.kind] : null;
    // only what an inventory can hold: starters, commons and unknown ids are refused by name
    if (!list || typeof b.item !== 'string' || !EVERYTHING[list].includes(b.item)) return reply(res, 400, { error: 'Objet inconnu, ou déjà à tout le monde.' });
    const user = await store.user(uid);
    if (!user) return reply(res, 404, { error: 'Aucun compte avec cet identifiant.' });
    if (isAdmin(user)) return reply(res, 409, { error: 'L’administrateur possède déjà tout le catalogue.' });
    const owned = await ownedOf(store, user);            // seeds a pre-economy account before anything is granted
    const had = owned[list].includes(b.item);
    let after = user;
    if (give && !had) after = await store.grant(uid, { kind: list, item: b.item });
    else if (!give && had) after = await store.setOwned(uid, { ...owned, [list]: owned[list].filter(x => x !== b.item) });
    if (!after) return reply(res, 404, { error: 'Aucun compte avec cet identifiant.' });
    if (after !== user) {
      onProfile(after);
      if (give) live.notify?.(uid, 'Cadeau de l’administrateur : ' + KIND_LABEL[b.kind] + ' ' + itemName(b.kind, b.item) + ' est à vous !');
    }
    reply(res, 200, { user: describe(after, live.connections()), owned: cleanOwned(after.owned ?? owned), changed: after !== user });
  }

  const routes = {
    'GET /api/admin/stats': async (_req, res) => {
      const [users, raw] = await Promise.all([store.listUsers({ limit: 100_000 }), statsOf(store)]);
      const conns = live.connections(), rooms = live.rooms(); const now = Date.now();
      const onlineIds = new Set(conns.map(c => c.userId).filter(Boolean));
      const stats = normaliseStats(raw);
      const seenSince = ms => users.filter(u => u.seen && now - u.seen < ms).length;
      const mem = process.memoryUsage();
      reply(res, 200, {
        accounts: {
          total: users.length, banned: users.filter(u => u.banned).length, new7d: users.filter(u => now - u.created < 7 * DAY_MS).length, new24h: users.filter(u => now - u.created < DAY_MS).length,
          online: onlineIds.size, active24h: seenSince(DAY_MS), active7d: seenSince(7 * DAY_MS), active30d: seenSince(30 * DAY_MS),
          coins: users.reduce((n, u) => n + (u.coins ?? 0), 0),
        },
        live: { connections: conns.length, guests: conns.filter(c => c.guest).length, rooms: rooms.length, races: rooms.filter(r => r.phase === 'race').length, racing: rooms.filter(r => r.phase === 'race').reduce((n, r) => n + r.players.length, 0) },
        races: { ...stats, recent: stats.recent.map(summary), days: Object.entries(stats.days).map(([day, d]) => ({ day, races: d.races, solo: d.solo, players: d.users.length })) },
        top: [...users].sort((a, b) => b.xp - a.xp).slice(0, 10).map(u => ({ id: u.id, name: u.name, xp: u.xp, level: levelFromXp(u.xp).level })),
        rich: [...users].sort((a, b) => (b.coins ?? 0) - (a.coins ?? 0)).slice(0, 10).map(u => ({ id: u.id, name: u.name, coins: u.coins ?? 0 })),
        server: { startedAt, uptime: Math.round(process.uptime()), rss: mem.rss, heap: mem.heapUsed, store: store.kind, node: process.version },
      });
    },
    'GET /api/admin/users': async (req, res, url) => {
      const q = nameKey(url.searchParams.get('q') ?? '').trim();
      const filter = url.searchParams.get('filter') ?? '', sort = url.searchParams.get('sort') ?? '';
      const conns = live.connections(); const now = Date.now();
      const onlineIds = new Set(conns.map(c => c.userId).filter(Boolean)), inRoom = new Set(conns.filter(c => c.room).map(c => c.userId).filter(Boolean));
      const keep = { online: u => onlineIds.has(u.id), room: u => inRoom.has(u.id), banned: u => !!u.banned, new: u => now - u.created < 7 * DAY_MS }[filter] ?? (() => true);
      const order = { seen: (a, b) => (b.seen ?? 0) - (a.seen ?? 0), xp: (a, b) => b.xp - a.xp, coins: (a, b) => (b.coins ?? 0) - (a.coins ?? 0) }[sort];
      let users = (await store.listUsers({ limit: 100_000 })).filter(u => (!q || nameKey(u.name).includes(q)) && keep(u));
      if (order) users = users.sort(order);
      reply(res, 200, { users: users.slice(0, USERS_MAX).map(u => describe(u, conns)), total: users.length });
    },
    'GET /api/admin/user': async (_req, res, url) => {
      const uid = id(url.searchParams.get('id')); const user = uid ? await store.user(uid) : null;
      if (!user) return reply(res, 404, { error: 'Aucun compte avec cet identifiant.' });
      const stats = await statsOf(store);
      reply(res, 200, {
        user: { ...describe(user, live.connections()), admin: isAdmin(user) || undefined },
        owned: isAdmin(user) ? EVERYTHING : cleanOwned(user.owned), stats: accountStats(user.stats),
        races: stats.recent.filter(r => (r.ranking ?? []).some(k => k.userId === user.id)).map(r => ({ ...summary(r), mine: r.ranking.find(k => k.userId === user.id) })),
      });
    },
    'GET /api/admin/race': async (_req, res, url) => {
      const rid = id(url.searchParams.get('id'));
      const race = rid ? (await statsOf(store)).recent.find(r => r.id === rid) : null;
      if (!race) return reply(res, 404, { error: 'Cette course n’est plus en mémoire.' });
      reply(res, 200, { race });
    },
    'GET /api/admin/live': (_req, res) => reply(res, 200, { connections: live.connections(), rooms: live.rooms() }),
    'POST /api/admin/users/ban': async (req, res, _url, admin) => {
      const b = await body(req); const uid = b && id(b.id); if (!uid) return reply(res, 400, { error: 'Compte manquant.' });
      if (uid === admin.id) return reply(res, 409, { error: 'L’administrateur ne peut pas se bannir lui-même.' });
      const user = await store.setBanned(uid, clean(b.reason) || 'Banni par l’administrateur');
      if (!user) return reply(res, 404, { error: 'Aucun compte avec cet identifiant.' });
      live.disconnectUser(uid, 'Compte banni' + (user.banned?.reason ? ' : ' + user.banned.reason : '') + '.');
      reply(res, 200, { user: describe(user, live.connections()) });
    },
    'POST /api/admin/users/unban': async (req, res) => {
      const b = await body(req); const uid = b && id(b.id); if (!uid) return reply(res, 400, { error: 'Compte manquant.' });
      const user = await store.setBanned(uid, null);
      if (!user) return reply(res, 404, { error: 'Aucun compte avec cet identifiant.' });
      reply(res, 200, { user: describe(user, live.connections()) });
    },
    'POST /api/admin/users/logout': async (req, res, _url, admin) => {
      const b = await body(req); const uid = b && id(b.id); if (!uid) return reply(res, 400, { error: 'Compte manquant.' });
      if (uid === admin.id) return reply(res, 409, { error: 'Déconnectez-vous depuis Compte.' });
      await store.dropSessionsOf(uid);
      live.disconnectUser(uid, 'Session fermée par l’administrateur.');
      reply(res, 200, {});
    },
    'POST /api/admin/coins': async (req, res) => {
      const b = await body(req); const uid = b && id(b.id); if (!uid) return reply(res, 400, { error: 'Compte manquant.' });
      if (!Number.isSafeInteger(b.amount) || Math.abs(b.amount) > COINS_MAX) return reply(res, 400, { error: 'Un nombre entier de −100 000 à 100 000 politicoins.' });
      let user;
      if (b.amount >= 0) user = await store.addCoins(uid, b.amount);
      else {
        // taking back never goes below zero: what the account holds at most
        const now = await store.user(uid);
        user = now && ((await store.spendCoins(uid, Math.min(now.coins ?? 0, -b.amount))) ?? await store.user(uid));
      }
      if (!user) return reply(res, 404, { error: 'Aucun compte avec cet identifiant.' });
      onProfile(user);
      if (b.amount > 0) live.notify?.(uid, 'L’administrateur vous offre ' + b.amount.toLocaleString('fr-FR') + ' politicoins !');
      reply(res, 200, { user: { id: user.id, name: user.name, coins: user.coins } });
    },
    'POST /api/admin/xp': async (req, res) => {
      const b = await body(req); const uid = b && id(b.id); if (!uid) return reply(res, 400, { error: 'Compte manquant.' });
      if (!Number.isSafeInteger(b.amount) || b.amount < 0 || b.amount > COINS_MAX) return reply(res, 400, { error: 'Un nombre entier de 0 à 100 000 points d’expérience.' });
      const user = await store.addXp(uid, b.amount);
      if (!user) return reply(res, 404, { error: 'Aucun compte avec cet identifiant.' });
      onProfile(user);
      reply(res, 200, { user: describe(user, live.connections()) });
    },
    'POST /api/admin/grant': (req, res) => inventory(req, res, true),
    'POST /api/admin/revoke': (req, res) => inventory(req, res, false),
    'POST /api/admin/rooms/close': async (req, res) => {
      const b = await body(req); const code = b && typeof b.code === 'string' ? b.code.toUpperCase().trim() : '';
      if (!live.closeRoom(code)) return reply(res, 404, { error: 'Aucune salle avec ce code.' });
      reply(res, 200, {});
    },
    'POST /api/admin/rooms/command': async (req, res) => {
      const b = await body(req); if (!b || !b.cmd || typeof b.cmd !== 'object') return reply(res, 400, { error: 'Commande manquante.' });
      const r = await live.command(b.code, b.cmd);
      if (!r.ok) return reply(res, 400, { error: r.text });
      reply(res, 200, { text: r.text });
    },
    'POST /api/admin/connections/kick': async (req, res) => {
      const b = await body(req); const cid = b && id(b.id); if (!cid) return reply(res, 400, { error: 'Connexion manquante.' });
      if (!live.kick(cid)) return reply(res, 404, { error: 'Connexion inconnue.' });
      reply(res, 200, {});
    },
  };

  async function handle(req, res, path) {
    const route = routes[req.method + ' ' + path]; if (!route) return false;
    try {
      const admin = await requireAdmin(req);
      if (!admin) { reply(res, 401, { error: 'Réservé à l’administrateur : connectez-vous avec son compte.' }, { connection: 'close' }); return true; }
      await route(req, res, new URL(req.url ?? '/', 'http://x'), admin);
    } catch (e) { log.error('dashboard API failed:', e); if (!res.headersSent) reply(res, 500, { error: 'Erreur du serveur.' }); }
    return true;
  }
  return handle;
}
