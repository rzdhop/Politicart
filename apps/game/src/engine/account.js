// The client's side of accounts: the game server's account API over HTTP.
//
// DOM-free like the rest of the engine: `fetchImpl` is injected (the
// platform's fetch by default) and `base` is the server's origin, empty for
// the page's own (see net.js). Every call resolves -- never throws -- to
// { ok, status, ...body }, where a failed call carries `error`, a French
// sentence ready to show. Keeping the token is the caller's business.

/** How long a call may take before it is given up as « Serveur injoignable. »; an upload (the Workshop's images) gets longer. */
const TIMEOUT_MS = 15_000, SLOW_MS = 30_000;

async function call(fetchImpl, base, method, path, { token, body, cache = 'no-store' } = {}) {
  if (typeof fetchImpl !== 'function') return { ok: false, status: 0, error: 'Serveur injoignable.' };
  const url = (base ? base.replace(/\/+$/, '') : '.') + path;
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (token) headers.authorization = 'Bearer ' + token;
  try {
    // A server that never answers would leave every button that waits on this call disabled for good.
    const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(method === 'PUT' ? SLOW_MS : TIMEOUT_MS) : undefined;
    const r = await fetchImpl(url, { method, headers, body: body ? JSON.stringify(body) : undefined, cache, signal });
    let j = {}; try { j = await r.json(); } catch { /* an empty or non-JSON answer */ }
    return { ok: r.ok, status: r.status, ...j, error: r.ok ? undefined : j.error || 'Erreur du serveur (' + r.status + ').' };
  } catch {
    return { ok: false, status: 0, error: 'Serveur injoignable.' };
  }
}

/**
 * Create an account: { ok, token, profile } or { ok: false, error }.
 * `carry` is the guest's pot (catalog.js GUEST_CARRY), handed over once.
 *
 * @param {string} name
 * @param {string} password
 * @param {{ fetchImpl?: typeof fetch, base?: string, carry?: { xp: number, coins: number, races?: number } | null }} [options]
 */
export const register = (name, password, { fetchImpl = globalThis.fetch, base = '', carry = null } = {}) =>
  call(fetchImpl, base, 'POST', '/api/register', { body: carry ? { name, password, carry } : { name, password } });   // carry: the guest's pot (catalog.js GUEST_CARRY)

/** Log in: { ok, token, profile } or { ok: false, error }. */
export const login = (name, password, { fetchImpl = globalThis.fetch, base = '' } = {}) =>
  call(fetchImpl, base, 'POST', '/api/login', { body: { name, password } });

/** Change the account's password: { ok, token, profile } (a new session; the others are closed) or { ok: false, error }. */
export const changePassword = (token, current, next, { fetchImpl = globalThis.fetch, base = '' } = {}) =>
  call(fetchImpl, base, 'POST', '/api/password', { token, body: { current, next } });

/** End this session on the server. */
export const logout = (token, { fetchImpl = globalThis.fetch, base = '' } = {}) =>
  call(fetchImpl, base, 'POST', '/api/logout', { token, body: {} });

/** The profile behind a saved token: { ok, profile }, or status 401 once it expired. */
export const me = (token, { fetchImpl = globalThis.fetch, base = '' } = {}) =>
  call(fetchImpl, base, 'GET', '/api/me', { token });

/**
 * A solo race starts: ask the server for its ticket (owner decision D13).
 * The result is only paid with it, and the circuit and the level it was
 * issued for are the ones the reward uses. Resolves `{ ok, ticket }`.
 *
 * @param {string} token
 * @param {{ trackId?: string | null, difficulty?: string }} [race]
 */
export const startSoloRace = (token, { trackId = null, difficulty = 'normal' } = {}, { fetchImpl = globalThis.fetch, base = '' } = {}) =>
  call(fetchImpl, base, 'POST', '/api/race/start', { token, body: { trackId, difficulty } });
/**
 * Report a finished solo race: { ok, profile, gained, coins, bonus }, where
 * `gained` is the experience, `coins` the politicoins and `bonus`
 * { daily, levelUp, levelUpCoins } what they include. `trackId`, `charId`,
 * `time` and `bestLap` (seconds) feed the account's stats. `ticket` is the
 * one startSoloRace returned when this race began: without it the server pays
 * nothing and answers `unpaid: true`.
 *
 * @param {string} token
 * @param {{ rank: number, field: number, finished: boolean, trackId?: string | null, charId?: string | null, time?: number | null, bestLap?: number | null, pickups?: number, goals?: number, ticket?: string | null }} race
 */
export const reportRace = (token, { rank, field, finished, trackId = null, charId = null, time = null, bestLap = null, pickups = 0, goals = 0, ticket = null }, { fetchImpl = globalThis.fetch, base = '' } = {}) =>
  call(fetchImpl, base, 'POST', '/api/progress', { token, body: { rank, field, finished, trackId, charId, time, bestLap, pickups, goals, ticket } });   // pickups and goals: the run's own (DEC-064)

// ---------- The politicoins economy (DEC-032..035) ----------
// Every call is the account's own. The server prices and rolls everything;
// a refusal carries its sentence: 402 short of coins, 403 below the level,
// 409 already owned, 429 too many calls in a minute.
export const shop = {
  /** Buy candidate `id`: { ok, profile, bought: { kind: 'char', id, price } }. */
  buyChar: (token, id, { fetchImpl = globalThis.fetch, base = '' } = {}) => call(fetchImpl, base, 'POST', '/api/shop/char', { token, body: { id } }),
  /** Buy option `value` of part `category`: { ok, profile, bought: { kind: 'part', key, price } }. */
  buyPart: (token, category, value, { fetchImpl = globalThis.fetch, base = '' } = {}) => call(fetchImpl, base, 'POST', '/api/shop/part', { token, body: { category, value } }),
  /** Open a Politibox, or five at once (`count: 5`, the bundle): { ok, profile, drops, drop } (catalog.js rollBox each; `drop` the first). */
  openBox: (token, { count = 1, fetchImpl = globalThis.fetch, base = '' } = {}) => call(fetchImpl, base, 'POST', '/api/box/open', { token, body: count === 1 ? {} : { count } }),
  /** The friends' stats: { ok, friends: [{ id, name, level, stats, collection }] }. */
  friendStats: (token, { fetchImpl = globalThis.fetch, base = '' } = {}) => call(fetchImpl, base, 'GET', '/api/stats/friends', { token }),
};

/** What a failed roster call says when the server gave no sentence of its own. */
const ROSTER_FALLBACK = {
  401: 'Session expirée : reconnectez-vous avec le compte administrateur.',
  413: 'Distribution trop lourde pour le serveur : allégez les images.',
};

/**
 * Split call()'s answer into `{ ok, status, roster }`, the roster being the
 * body (the server's whole JSON document), or the failure with its `error`
 * and, for a refused roster, the `field` the server names.
 */
function rosterReply(r) {
  const { ok, status, error, field, ...body } = r;
  if (ok && body && typeof body === 'object' && !Array.isArray(body)) return { ok: true, status, roster: body };
  if (ok) return { ok: false, status, error: 'Réponse illisible du serveur.' };
  const out = { ok: false, status, error: (status in ROSTER_FALLBACK && /^Erreur du serveur/.test(error)) ? ROSTER_FALLBACK[status] : error };
  if (typeof field === 'string') out.field = field;
  return out;
}

// ---------- The admin's dashboard (DEC-030) ----------
// Every call is the admin's: 401 for anyone else, which the store treats as an
// expired session. The answers are the server's JSON bodies (dashboard.js).
export const dashboard = {
  /** { ok, accounts, live, races, top } */
  stats: (token, { fetchImpl = globalThis.fetch, base = '' } = {}) => call(fetchImpl, base, 'GET', '/api/admin/stats', { token }),
  /** { ok, users }, filtered by `q` (a part of a name) when given. */
  users: (token, q = '', { fetchImpl = globalThis.fetch, base = '', filter = '', sort = '' } = {}) => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (filter) params.set('filter', filter);
    if (sort) params.set('sort', sort);
    const qs = params.toString();
    return call(fetchImpl, base, 'GET', '/api/admin/users' + (qs ? '?' + qs : ''), { token });
  },
  /** One account in full: { ok, user, owned, stats, races }. */
  user: (token, id, { fetchImpl = globalThis.fetch, base = '' } = {}) => call(fetchImpl, base, 'GET', '/api/admin/user?id=' + encodeURIComponent(id), { token }),
  /** One remembered race with its ranking: { ok, race }. */
  race: (token, id, { fetchImpl = globalThis.fetch, base = '' } = {}) => call(fetchImpl, base, 'GET', '/api/admin/race?id=' + encodeURIComponent(id), { token }),
  /** Give account `id` a candidate, a part or a trail (`kind` 'char' | 'part' | 'trail'): { ok, user, owned, changed }. */
  grantItem: (token, id, kind, item, { fetchImpl = globalThis.fetch, base = '' } = {}) => call(fetchImpl, base, 'POST', '/api/admin/grant', { token, body: { id, kind, item } }),
  /** Take it back: { ok, user, owned, changed }. */
  revokeItem: (token, id, kind, item, { fetchImpl = globalThis.fetch, base = '' } = {}) => call(fetchImpl, base, 'POST', '/api/admin/revoke', { token, body: { id, kind, item } }),
  /** Give account `id` `amount` experience (0 to 100 000): { ok, user }. */
  grantXp: (token, id, amount, { fetchImpl = globalThis.fetch, base = '' } = {}) => call(fetchImpl, base, 'POST', '/api/admin/xp', { token, body: { id, amount } }),
  /** { ok, connections, rooms } */
  live: (token, { fetchImpl = globalThis.fetch, base = '' } = {}) => call(fetchImpl, base, 'GET', '/api/admin/live', { token }),
  ban: (token, id, reason, { fetchImpl = globalThis.fetch, base = '' } = {}) => call(fetchImpl, base, 'POST', '/api/admin/users/ban', { token, body: { id, reason } }),
  unban: (token, id, { fetchImpl = globalThis.fetch, base = '' } = {}) => call(fetchImpl, base, 'POST', '/api/admin/users/unban', { token, body: { id } }),
  logoutUser: (token, id, { fetchImpl = globalThis.fetch, base = '' } = {}) => call(fetchImpl, base, 'POST', '/api/admin/users/logout', { token, body: { id } }),
  closeRoom: (token, code, { fetchImpl = globalThis.fetch, base = '' } = {}) => call(fetchImpl, base, 'POST', '/api/admin/rooms/close', { token, body: { code } }),
  kick: (token, id, { fetchImpl = globalThis.fetch, base = '' } = {}) => call(fetchImpl, base, 'POST', '/api/admin/connections/kick', { token, body: { id } }),
  /** Any command on room `code`, lobby or race (DEC-031): { ok, text }. */
  command: (token, code, cmd, { fetchImpl = globalThis.fetch, base = '' } = {}) => call(fetchImpl, base, 'POST', '/api/admin/rooms/command', { token, body: { code, cmd } }),
  /** Give account `id` `amount` politicoins (up to 100 000; a negative amount takes back): { ok, user: { id, name, coins } }. */
  grantCoins: (token, id, amount, { fetchImpl = globalThis.fetch, base = '' } = {}) => call(fetchImpl, base, 'POST', '/api/admin/coins', { token, body: { id, amount } }),
};

/** The cast the admin set, the same for every player: { ok, roster } or { ok: false, error }. Public. */
export const fetchRoster = async ({ fetchImpl = globalThis.fetch, base = '' } = {}) =>
  // 'no-cache': the browser keeps the cast and asks the server whether it changed (its ETag); unchanged, the megabytes are not sent again
  rosterReply(await call(fetchImpl, base, 'GET', '/api/roster', { cache: 'no-cache' }));

/**
 * The admin saves the cast for every player: { ok, roster } (the roster as
 * the server stored it), or { ok: false, status, error, field? } -- 400 names
 * the bad field, 401 means the session is no longer the admin's, 413 too large.
 */
export const saveRoster = async (roster, token, { fetchImpl = globalThis.fetch, base = '' } = {}) =>
  rosterReply(await call(fetchImpl, base, 'PUT', '/api/admin/roster', { token, body: roster }));
