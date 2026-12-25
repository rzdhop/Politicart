// Accounts over HTTP: sign up, log in, log out, who am I, and the experience
// a solo race earns.
//
//   POST /api/register  {name, password}         -> {token, profile}
//   POST /api/login     {name, password}         -> {token, profile}
//   POST /api/logout    (Authorization: Bearer)  -> {}
//   GET  /api/me        (Authorization: Bearer)  -> {profile}
//   POST /api/password  {current, next} -> {token, profile}   (Bearer; closes every other session)
//   POST /api/progress  {rank, field, finished, trackId?, charId?, time?, bestLap?}
//                       -> {profile, gained, coins, bonus: {daily, levelUp, levelUpCoins}}   (Bearer)
//
// Errors answer {error} with a 4xx status, in French, ready to show. The
// token is a random 64-hex string the client keeps; it travels in the
// Authorization header, never in a cookie, so the API can stay open to every
// origin (the GitHub Pages build calls it from another one).
//
// Passwords are hashed with scrypt and a per-user salt; only the hash is
// stored. The game is "not serious for now" (no anti-cheat): a solo race's
// result is the client's word, so the only guard is a minimum time between
// two solo rewards. A solo race pays like a team race (economy.js
// settleRace): `gained` is the experience, `coins` the politicoins, `bonus`
// says which bonuses they include; `trackId` (a circuit id), `charId` (a
// candidate id), `time` and `bestLap` (seconds, 5 to 3600) feed the stats
// and are ignored when they are anything else.
//
// One name is reserved for the administrator (admin.js): sign-ups under it,
// or anything that looks like it, are refused. Its profile carries
// `admin: true`, and `requireAdmin(req)` guards admin-only routes.
//
// An account the admin banned (dashboard.js) cannot log in (403, with the
// reason) and has no valid session: the store answers null for its tokens.
import { randomBytes, scrypt as scryptCb, scryptSync, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

import { cleanPot } from '../../game/src/engine/catalog.js';
import { CHARACTERS, TRACKS, difficultyOf } from '../../game/src/engine/data.js';
import { profileOf } from '../../game/src/engine/progress.js';
import { adminConfig, isAdminUser, isReservedName } from './admin.js';
import { bonusOf, ownedOf, seconds, settleRace } from './economy.js';
import { giftHook } from './gifts.js';
import { nameKey } from './store.js';

const scryptRaw = promisify(scryptCb);

// scrypt runs on Node's four pool threads, which also read every file the server serves: a burst of logins used to
// take them all, and a page waited half a minute behind 300 wrong passwords. Two hashes run at a time; the next
// SCRYPT_QUEUE wait their turn, and past that the caller is told to come back (ServerBusy).
const SCRYPT_RUNNING = 2, SCRYPT_QUEUE = 32;
export class ServerBusy extends Error {}
let hashing = 0; const waiting = [];
async function scrypt(pw, salt, len) {
  if (hashing >= SCRYPT_RUNNING) {
    if (waiting.length >= SCRYPT_QUEUE) throw new ServerBusy('too many passwords to hash');
    await new Promise(go => waiting.push(go));
  } else hashing++;
  try { return await scryptRaw(pw, salt, len); }
  finally { const next = waiting.shift(); if (next) next(); else hashing--; }   // the slot passes straight to the next in line
}
// A solo race is played on the player's machine, so its result is the client's word. It is held to a ticket the
// server issued when the race started (owner decision D13): one ticket per account at a time, used once, and a
// reward only for a result that comes at least a race later, with a race time the clock since the ticket allows.
// A lap is about 5.4 km and a kart boosting all the way does 63 m/s: no race under SOLO_MIN_S. The ticket also
// fixes the circuit and the level, so neither can be changed at the finish. What a day of solo races pays in
// all is capped where the race is paid (economy.js settleRace, catalog.js SOLO_DAILY_COINS).
export const SOLO_MIN_S = 75;
/** A ticket not used after this long is void (a race, its pauses and a long look at the results fit in it). */
export const TICKET_TTL_MS = 30 * 60_000;
/** A race time may exceed the clock since its ticket by this much (s): the request that fetched the ticket took a moment. */
export const TICKET_SLACK_S = 2;
/** Above this many tickets in memory, the void ones are swept before a new one is issued. */
const TICKET_SWEEP = 5000;
const LOGIN_WINDOW_MS = 60_000, LOGIN_TRIES = 10, LOGIN_OK = 30;
// Failed logins per account. An address that keeps failing on an account is locked out of it (ACCOUNT_TRIES), so
// whoever guesses at an account locks only themselves; the account as a whole locks at ACCOUNT_GLOBAL times that,
// which still bounds a guesser who changes address and costs ten times more to turn against the account's owner.
const ACCOUNT_WINDOW_MS = 15 * 60_000, ACCOUNT_TRIES = 10, ACCOUNT_GLOBAL = 10, ACCOUNT_CAP = 10_000;
const TRACK_IDS = TRACKS.map(t => t.id);
const CHAR_IDS = CHARACTERS.map(c => c.id);
const NO_BONUS = Object.freeze({ daily: false, levelUp: false, levelUpCoins: 0 });

/** Why a name cannot be an account name, or null. 3 to 16 letters, digits, - _ . */
export function badName(name) {
  if (typeof name !== 'string') return 'Pseudo manquant.';
  if (name.length < 3 || name.length > 16) return 'Le pseudo fait de 3 à 16 caractères.';
  if (!/^[\p{L}\p{N}_.-]+$/u.test(name)) return 'Lettres, chiffres, tiret, point et souligné seulement (pas d’espace).';
  // One alphabet per name: a Cyrillic or Greek letter among Latin ones is how a name is made to read as another's
  // (the admin's, a friend's) while being a different string to every comparison.
  if (/\p{Script=Latin}/u.test(name) && /(?!\p{Script=Latin})\p{L}/u.test(name)) return 'Un seul alphabet par pseudo.';
  return null;
}

/** Why a password is refused, or null. */
export function badPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 6) return 'Le mot de passe fait au moins 6 caractères.';
  if (pw.length > 128) return 'Mot de passe trop long.';
  return null;
}

// The one definition of the stored format: scrypt$<32 hex salt>$<128 hex key>.
const SALT_BYTES = 16, KEY_BYTES = 64;
const formatHash = (salt, key) => 'scrypt$' + salt.toString('hex') + '$' + key.toString('hex');

export async function hashPassword(pw) {
  const salt = randomBytes(SALT_BYTES);
  return formatHash(salt, await scrypt(pw, salt, KEY_BYTES));
}

/**
 * hashPassword, synchronously: the same format, for a caller that cannot
 * await (the e2e suite's Playwright config hashes its test-only admin
 * password at load). Blocks the thread for one scrypt, so never call it
 * while serving requests.
 */
export function hashPasswordSync(pw) {
  const salt = randomBytes(SALT_BYTES);
  return formatHash(salt, scryptSync(pw, salt, KEY_BYTES));
}

export async function checkPassword(pw, stored) {
  const [kind, salt, hex] = String(stored).split('$');
  if (kind !== 'scrypt' || !salt || !hex) return false;
  const want = Buffer.from(hex, 'hex');
  const got = await scrypt(String(pw), Buffer.from(salt, 'hex'), want.length);
  return timingSafeEqual(got, want);
}

/**
 * How far to believe X-Forwarded-For (TRUST_PROXY): 0 or unset, not at all,
 * the socket's address is the client's (a server reached directly, where the
 * header is whatever the client typed); a number N, the server sits behind N
 * proxies that each append the address they saw, so the client is N entries
 * from the right of the chain, which no client can forge; 'first', the
 * leftmost entry, which a client CAN forge unless the outermost proxy
 * overwrites the header; 'cloudflare', the CF-Connecting-IP header, which
 * Cloudflare sets itself on every request and a client cannot forge THROUGH
 * Cloudflare -- so only where nothing but Cloudflare can reach the server (a
 * tunnel, or a firewall that admits Cloudflare's ranges alone).
 */
export const parseTrustProxy = v => (v === 'first' || v === 'cloudflare' ? v : Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : 0);
const TRUST_PROXY = parseTrustProxy(process.env.TRUST_PROXY);

/** The address a request (or a socket's upgrade request) comes from, for the limits kept per address. */
export function clientAddress(req, trustProxy = TRUST_PROXY) {
  const socket = req.socket?.remoteAddress || '?';
  if (!trustProxy) return socket;
  const chain = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
  if (trustProxy === 'cloudflare') return String(req.headers['cf-connecting-ip'] || '').trim() || chain[0] || socket;
  if (trustProxy === 'first') return chain[0] || socket;
  chain.push(socket);
  return chain[Math.max(0, chain.length - 1 - trustProxy)];
}

/**
 * What a limit is kept under for an address: an IPv4 address as it is (also
 * when it arrives as ::ffff:a.b.c.d), an IPv6 one cut to its /64 -- a home or
 * a phone is handed a whole /64, so counting full addresses gave each client
 * 2^64 fresh counters.
 */
export function addressKey(ip) {
  ip = String(ip);
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (v4) return v4[1];
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('%')[0].toLowerCase().split('::');
  const left = head ? head.split(':') : [], right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return groups.slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

/** The bearer token of a request, or null. */
export function bearer(req) {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : null;
}

function readJson(req, limit = 4096) {
  return new Promise(ok => {
    let size = 0; const parts = [];
    req.on('data', c => { size += c.length; if (size > limit) { req.destroy(); ok(null); } else parts.push(c); });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch { ok(null); } });
    req.on('error', () => ok(null));
  });
}

/**
 * The account API on `store`. Returns `handle(req, res, path)`, which answers
 * and returns true for the paths above, false for any other. `onProfile(user)`
 * is told whenever an account's experience changes, so live connections can
 * be updated. `tries` caps sign-ups and failed logins per address and minute.
 * `admin` is `{ user, hash }` (admin.js); its name is reserved even without a
 * hash. `accountLock` `{ tries, windowMs, now }` caps failed logins per
 * account (default 10 per 15 minutes), however many addresses they come from.
 *
 * `handle.profile(user)` is the one way to build a profile for the client,
 * admin flag and inventory included (async: it may seed a pre-economy
 * inventory); `handle.ownedOf(user)` is that inventory (economy.js ownedOf);
 * `handle.requireAdmin(req)` resolves to the admin's user record for a
 * Bearer session of the admin, else null; `handle.isAdmin(user)` says whether
 * a user record is the admin's. `onSoloRace(user, race)` is told of every
 * solo race rewarded, for the dashboard's counters. `now` is the clock of
 * solo rewards (the daily bonus, the gap between two rewards). `game()` gives
 * (`soloMinS`: the shortest solo race that is paid, SOLO_MIN_S; lowered only by the browser tests' server.)
 * the admin's game settings at the time of a race (roster.js gameOf), whose
 * multipliers settleRace applies; none by default.
 */
export function accountApi(store, { onProfile = () => {}, onSoloRace = () => {}, tries: maxTries = LOGIN_TRIES, admin, accountLock = {}, now: raceClock = Date.now, trustProxy = TRUST_PROXY, gifts: giftList, game = () => undefined, soloMinS = SOLO_MIN_S } = {}) {
  const adminCfg = adminConfig(admin);
  const isAdmin = user => isAdminUser(adminCfg, user);
  /** What an account owns: the admin everything, a pre-economy account seeded once. */
  const owned = user => ownedOf(store, user, { admin: isAdmin(user) });
  const gifts = giftHook(store, { gifts: giftList, seed: user => ownedOf(store, user) });
  /** The client's view of an account: `admin: true` for the admin only, no key otherwise. */
  const profile = async user => {
    // a gift due to this account (gifts.js) is in the inventory before the profile is built
    if (!isAdmin(user)) user = await gifts.deliver(user);
    return profileOf(user, { admin: isAdmin(user), owned: await owned(user) });
  };
  /** The admin's user record when the request carries a live session of the admin, else null. */
  const requireAdmin = async req => {
    if (!adminCfg.enabled) return null;
    const user = await store.sessionUser(bearer(req));
    return isAdmin(user) ? user : null;
  };
  const tickets = new Map();        // user id -> { id, at, trackId, difficulty }: the solo race that account has running
  const tries = new Map();          // ip -> { n, since }

  const reply = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*', ...headers });
    res.end(JSON.stringify(body));
  };
  const addr = req => addressKey(clientAddress(req, trustProxy));
  /** Whether this address has used up its tries for now. */
  const blocked = req => { const t = tries.get(addr(req)); return !!t && Date.now() - t.since <= LOGIN_WINDOW_MS && t.n >= maxTries; };
  /** Count one try (a failed login, or any sign-up) against this address. */
  const count = req => {
    const ip = addr(req), now = Date.now(); const t = tries.get(ip);
    if (!t || now - t.since > LOGIN_WINDOW_MS) tries.set(ip, { n: 1, since: now }); else t.n++;
    if (tries.size > 10_000) tries.clear();      // never grows without bound
  };
  /** Give back a try counted before its password was hashed and found right. */
  const refund = req => { const t = tries.get(addr(req)); if (t && t.n > 0) t.n--; };
  // Right passwords are hashed too: an address is held to LOGIN_OK of them a minute, whatever the account.
  const logins = new Map();          // ip -> { n, since }
  const loginBudget = req => {
    const ip = addr(req), now = Date.now(); const t = logins.get(ip);
    if (!t || now - t.since > LOGIN_WINDOW_MS) { logins.set(ip, { n: 1, since: now }); if (logins.size > 10_000) logins.clear(); return true; }
    return ++t.n <= LOGIN_OK;
  };
  const TOO_MANY = { error: 'Trop d’essais, patientez une minute.' };

  // ---- failed logins per account (name key -> { n, since }), fixed window
  const { tries: accTries = ACCOUNT_TRIES, windowMs: accWindow = ACCOUNT_WINDOW_MS, now: clock = Date.now } = accountLock;
  const failures = new Map();
  /** Seconds until `key` may try again, or 0 if it may now. */
  const lockedFor = (key, tries = accTries) => {
    const f = failures.get(key); if (!f) return 0;
    const left = f.since + accWindow - clock();
    if (left <= 0) { failures.delete(key); return 0; }
    return f.n >= tries ? Math.ceil(left / 1000) : 0;
  };
  /**
   * Count one failed login against an existing account. Bounded: expired
   * entries go first, then the oldest ones not locked out, so flooding the
   * map with other names cannot free an account that is locked.
   */
  const fail = key => {
    const t = clock(); const f = failures.get(key);
    if (f && t - f.since < accWindow) { f.n++; return; }
    failures.delete(key); failures.set(key, { n: 1, since: t });
    if (failures.size <= ACCOUNT_CAP) return;
    for (const [k, v] of failures) if (t - v.since >= accWindow) failures.delete(k);
    for (const [k, v] of failures) { if (failures.size <= ACCOUNT_CAP) break; if (v.n < accTries && k !== key) failures.delete(k); }
  };
  const session = async req => store.sessionUser(bearer(req));

  const routes = {
    'POST /api/register': async (req, res) => {
      if (blocked(req)) return reply(res, 429, TOO_MANY);
      count(req);
      const b = await readJson(req); if (!b) return reply(res, 400, { error: 'Requête illisible.' });
      const name = typeof b.name === 'string' ? b.name.trim() : b.name;
      const why = badName(name) || badPassword(b.password); if (why) return reply(res, 400, { error: why });
      if (isReservedName(adminCfg, name)) return reply(res, 409, { error: 'Ce pseudo est réservé.' });
      let user = await store.createUser({ name, hash: await hashPassword(b.password) });
      if (!user) return reply(res, 409, { error: 'Ce pseudo est déjà pris.' });
      await store.touchSeen(user.id);
      // What the player earned as a guest (D10), handed over once, here: the client's word, so cleanPot caps it at
      // GUEST_CARRY, a welcome bonus at most. It levels the account like any experience, without the level's coins.
      const pot = cleanPot(b.carry);
      if (pot.xp) user = (await store.addXp(user.id, pot.xp)) ?? user;
      if (pot.coins) user = (await store.addCoins(user.id, pot.coins)) ?? user;
      reply(res, 200, { token: await store.createSession(user.id), profile: await profile(user), carried: { xp: pot.xp, coins: pot.coins } });
    },
    'POST /api/login': async (req, res) => {
      // The try is counted here, before anything is awaited, and given back if the password was right. Counted
      // after the hash, a burst of wrong passwords sent at once were all hashed before the first of them counted.
      // Only failures stay counted, so players sharing an address can still log in.
      if (blocked(req) || !loginBudget(req)) return reply(res, 429, TOO_MANY);
      count(req);
      const b = await readJson(req); if (!b) return reply(res, 400, { error: 'Requête illisible.' });
      const key = typeof b.name === 'string' ? nameKey(b.name.trim()) : null;
      // a locked account answers before any lookup or scrypt, even to the right password: locked for this address, or for everyone
      const mine = key + '|' + addr(req);
      const wait = key ? Math.max(lockedFor(mine), lockedFor(key, accTries * ACCOUNT_GLOBAL)) : 0;
      if (wait) return reply(res, 429, { error: 'Trop d’essais pour ce compte, réessayez dans ' + Math.ceil(wait / 60) + ' min.' }, { 'retry-after': String(wait), 'access-control-expose-headers': 'retry-after' });
      const user = key ? await store.userByName(b.name.trim()) : null;
      if (!user || !(await checkPassword(b.password, user.hash))) {
        if (user) { fail(key); fail(mine); }   // only real accounts: the map stays as small as the user base
        return reply(res, 401, { error: 'Pseudo ou mot de passe incorrect.' });
      }
      refund(req);
      failures.delete(key); failures.delete(mine);
      if (user.banned) return reply(res, 403, { error: 'Compte banni' + (user.banned.reason ? ' : ' + user.banned.reason : '') + '.' });
      await store.touchSeen(user.id);
      reply(res, 200, { token: await store.createSession(user.id), profile: await profile(user) });
    },
    // A new password for the session's account: the current one is asked again (a stolen session alone changes nothing),
    // every session is closed (store.setHash) and a fresh one answered. The admin's is the server's configuration.
    'POST /api/password': async (req, res) => {
      if (blocked(req)) return reply(res, 429, TOO_MANY);
      count(req);                                  // before anything is awaited, as for a login
      const user = await session(req); if (!user) { refund(req); return reply(res, 401, { error: 'Session expirée.' }); }
      const b = await readJson(req); if (!b) return reply(res, 400, { error: 'Requête illisible.' });
      if (isAdmin(user)) { refund(req); return reply(res, 403, { error: 'Le mot de passe de l’administrateur se règle dans la configuration du serveur.' }); }
      const why = badPassword(b.next); if (why) { refund(req); return reply(res, 400, { error: why }); }
      if (!(await checkPassword(b.current, user.hash))) return reply(res, 401, { error: 'Mot de passe actuel incorrect.' });
      refund(req);
      const after = await store.setHash(user.id, await hashPassword(b.next));
      if (!after) return reply(res, 401, { error: 'Session expirée.' });
      reply(res, 200, { token: await store.createSession(after.id), profile: await profile(after) });
    },
    'POST /api/logout': async (req, res) => { await store.dropSession(bearer(req)); reply(res, 200, {}); },
    'GET /api/me': async (req, res) => {
      const user = await session(req); if (!user) return reply(res, 401, { error: 'Session expirée.' });
      reply(res, 200, { profile: await profile(user) });
    },
    // A solo race starts: its ticket (D13). A new start replaces the account's previous ticket, used or not.
    'POST /api/race/start': async (req, res) => {
      const user = await session(req); if (!user) return reply(res, 401, { error: 'Session expirée.' });
      const b = await readJson(req); if (!b) return reply(res, 400, { error: 'Requête illisible.' });
      const now = raceClock();
      if (tickets.size > TICKET_SWEEP) for (const [id, t] of tickets) if (now - t.at > TICKET_TTL_MS) tickets.delete(id);
      const id = randomBytes(12).toString('base64url');
      tickets.set(user.id, { id, at: now, trackId: TRACK_IDS.includes(b.trackId) ? b.trackId : null, difficulty: difficultyOf(b.difficulty).id });
      reply(res, 200, { ticket: id });
    },
    'POST /api/progress': async (req, res) => {
      const user = await session(req); if (!user) return reply(res, 401, { error: 'Session expirée.' });
      const b = await readJson(req); if (!b) return reply(res, 400, { error: 'Requête illisible.' });
      const now = raceClock();
      // the ticket this account holds, if the report names it and it is still good; used up either way
      const held = tickets.get(user.id), ticket = held && typeof b.ticket === 'string' && b.ticket === held.id && now - held.at <= TICKET_TTL_MS ? held : null;
      if (ticket) tickets.delete(user.id);
      const elapsed = ticket ? (now - ticket.at) / 1000 : 0;
      // no ticket, or a result sooner than any race: nothing is paid and nothing is counted, and the reply says so
      if (!ticket || elapsed < soloMinS) return reply(res, 200, { profile: await profile(user), gained: 0, coins: 0, bonus: NO_BONUS, unpaid: true });
      // a finish is one the race's own time makes possible: long enough for a lap, no longer than the clock since the ticket
      const time = seconds(b.time), finished = b.finished === true && time !== null && time >= soloMinS && time <= elapsed + TICKET_SLACK_S;
      const field = Number.isInteger(b.field) && b.field > 1 && b.field <= 12 ? b.field : 6;
      const race = {
        rank: Math.max(0, Math.floor(Number(b.rank) || 0)), field, finished,
        trackId: ticket.trackId, charId: CHAR_IDS.includes(b.charId) ? b.charId : null,
        time: finished ? time : null, bestLap: seconds(b.bestLap), solo: true,
        pickups: b.pickups, goals: b.goals,   // the run's own (DEC-064): settleRace caps both
        difficulty: ticket.difficulty,        // the solo level (D9), as the race started
      };
      await owned(user);             // a pre-economy account is seeded with the level it had before this race
      const settled = await settleRace(store, user, race, { now, game: game() });
      if (!settled) return reply(res, 401, { error: 'Session expirée.' });
      const { after, gain } = settled;
      onProfile(after);
      onSoloRace(after, race);
      reply(res, 200, { profile: await profile(after), gained: gain.xp, coins: gain.coins, bonus: bonusOf(gain) });
    },
  };

  async function handle(req, res, path) {
    if (req.method === 'OPTIONS' && path.startsWith('/api/')) {
      res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, PUT, OPTIONS', 'access-control-allow-headers': 'content-type, authorization', 'access-control-max-age': '86400' });
      res.end(); return true;
    }
    const route = routes[req.method + ' ' + path]; if (!route) return false;
    try { await route(req, res); }
    catch (e) {
      if (e instanceof ServerBusy) { if (!res.headersSent) reply(res, 503, { error: 'Serveur très sollicité, réessayez dans un instant.' }, { 'retry-after': '5', 'access-control-expose-headers': 'retry-after' }); return true; }
      console.error('account API failed:', e); if (!res.headersSent) reply(res, 500, { error: 'Erreur du serveur.' });
    }
    return true;
  }
  handle.profile = profile;
  handle.ownedOf = owned;
  handle.requireAdmin = requireAdmin;
  handle.isAdmin = isAdmin;
  handle.giftNotice = userId => gifts.takeNotice(userId);
  return handle;
}
