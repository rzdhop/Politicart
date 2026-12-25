// The client's side of the team race: one WebSocket to the game server, and
// what it last said (DEC-014).
//
// DOM-free, like every engine module. The transport is the platform's
// WebSocket unless a test injects another with setTransport(), in the same
// spirit as input.js's setInputSource. The module keeps a small immutable
// view -- connection status, own id, the room, the last error -- that the UI
// store mirrors through onNet(). Race traffic does not go through that view:
// the race start, the 30 Hz snapshots and the results go to the handlers
// registered with onRace/onSnap/onResults, which the networked race (netrace.js)
// consumes without re-rendering React thirty times a second.
//
// The same connection carries the social side of an account: hello sends the
// session token (none for a guest), and the view also holds the friend list,
// the last invitation received and the last notice. Profile updates (the
// experience a team race earned) go to the handler registered with onProfile.

let Transport = typeof WebSocket === 'undefined' ? null : WebSocket;
let ws = null;
/**
 * The protocol this client speaks: the game server's PROTOCOL (apps/server/src/server.js; net.test.js checks the two
 * are equal). /api/kr gives the server's; a page that finds another number is not the server's build, and looks for a
 * newer one (src/update.js).
 */
export const PROTOCOL = 5;

let view = Object.freeze({ status: 'idle', id: null, room: null, error: null, friends: [], invite: null, notice: null });
const viewListeners = new Set();
const handlers = { race: null, snap: null, results: null, profile: null, kartJoin: null, pong: null };
let pendingName = '';
let pendingToken = null;
// Coming back after a lost socket. The server holds a player's seat in a room for a moment (server.js holdMs) and
// names it by the `resume` token of its welcome: a new socket that says it in hello takes the seat back, the same
// player id, the race still running. BACKOFF: when the tries are made (ms after the previous one); they end well
// inside the server's 20 seconds.
const BACKOFF = [400, 800, 1600, 3200, 6400];
let resume = null, lastUrl = null, tries = 0, retry = null, resuming = false;

function publish(patch) {
  view = Object.freeze({ ...view, ...patch });
  for (const fn of viewListeners) fn(view);
}

/** Use another WebSocket implementation (tests). */
export function setTransport(Impl) { Transport = Impl; }

/** The current connection view: { status, id, room, error, friends, invite, notice }. */
export const getNet = () => view;

/** Subscribe to view changes. Returns the unsubscribe function. */
export function onNet(fn) { viewListeners.add(fn); return () => { viewListeners.delete(fn); }; }

/** Register the race consumers. Each takes the server's message. */
export function onRace(fn) { handlers.race = fn; }
export function onSnap(fn) { handlers.snap = fn; }
/** fn(server, client): the protocol number the server speaks, at every welcome (a tab that outlived a deploy finds out here). */
export function onProtocol(fn) { handlers.protocol = fn; }
export function onResults(fn) { handlers.results = fn; }
/** A kart joined the race in progress (the admin as a god). */
export function onKartJoin(fn) { handlers.kartJoin = fn; }
/** The server's echo of a ping (sendPing): `fn({ n, at })`. */
export function onPong(fn) { handlers.pong = fn; }
/**
 * `fn(profile, gained, coins, bonus)` whenever the server says who we are or
 * what a race earned: `gained` experience, `coins` politicoins, `bonus`
 * { daily, levelUp, levelUpCoins } (null on a welcome).
 */
export function onProfile(fn) { handlers.profile = fn; }

/**
 * ws://host/ws or wss://host/ws for the game server. That is the page's own
 * origin, unless `base` names a remote server (e.g. https://kr.onrender.com),
 * as the GitHub Pages build does: Pages is static and cannot host the rooms.
 */
export function serverUrl(loc, base = '') {
  const at = base ? new URL(base) : loc;
  return (at.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + at.host + '/ws';
}

/**
 * One request to the game server's /api/kr probe, at the page's origin or at
 * `base`: `{ status, protocol }`, where `status` is
 *   'up'      a game server answered (`protocol` is its number, 0 if it gave none);
 *   'absent'  something answered and it is not a game server: the static
 *             build's 404, a dev server's HTML. Asking again would not help;
 *   'down'    nothing answered: the network failed, the request was aborted,
 *             or a gateway said 5xx, as a host's proxy does while the host
 *             wakes. Worth asking again.
 * @returns {Promise<{ status: 'up' | 'absent' | 'down', protocol: number }>}
 */
export async function probe(fetchImpl = globalThis.fetch, base = '', { signal } = {}) {
  if (typeof fetchImpl !== 'function') return { status: 'absent', protocol: 0 };
  let r;
  try {
    r = await fetchImpl(base ? base.replace(/\/+$/, '') + '/api/kr' : './api/kr', { cache: 'no-store', signal });
  } catch { return { status: 'down', protocol: 0 }; }
  if (!r.ok) return { status: r.status >= 500 ? 'down' : 'absent', protocol: 0 };
  try {
    const j = await r.json();
    return j && j.kr === 'server' ? { status: 'up', protocol: Number(j.protocol) || 0 } : { status: 'absent', protocol: 0 };
  } catch { return { status: 'absent', protocol: 0 }; }
}

/** Whether the game server answers its /api/kr probe, at the page's origin or at `base`. One request, no retry. */
export async function probeServer(fetchImpl = globalThis.fetch, base = '') {
  return (await probe(fetchImpl, base)).status === 'up';
}

/** The pauses between two probes of a host that does not answer, in ms; the last one repeats. */
export const PROBE_BACKOFF = [1000, 2000, 4000, 8000];

/**
 * Ask the game server until it answers: the same `{ status, protocol }` as
 * probe(). A free host sleeps and takes about a minute to wake, during which
 * its proxy either holds the request or refuses it, so a probe that is 'down'
 * is asked again after a pause (PROBE_BACKOFF), and one left without an
 * answer for `attemptMs` is abandoned and asked again. `onSlow()` is called
 * once if nothing has answered after `slowMs`: the moment to tell the player
 * the server is waking. After `budgetMs` in all the answer is 'down' and
 * nothing more is asked, so a page with no server at all does not wait for
 * ever. 'up' and 'absent' end it at once.
 *
 * `timers` ({ set, clear, now }) is the clock, for the tests.
 * @param {{ fetchImpl?: typeof fetch, base?: string, onSlow?: () => void, slowMs?: number, budgetMs?: number, attemptMs?: number,
 *   timers?: { set: (f: () => void, ms: number) => unknown, clear: (id: any) => void, now: () => number } }} [options]
 * @returns {Promise<{ status: 'up' | 'absent' | 'down', protocol: number }>}
 */
export async function waitForServer({
  fetchImpl = globalThis.fetch, base = '', onSlow, slowMs = 1500, budgetMs = 90000, attemptMs = 30000,
  timers = { set: (f, ms) => setTimeout(f, ms), clear: id => clearTimeout(id), now: () => Date.now() },
} = {}) {
  const start = timers.now();
  /** @type {unknown} */
  let slow = onSlow ? timers.set(() => { slow = null; onSlow(); }, slowMs) : null;
  try {
    for (let attempt = 0; ; attempt++) {
      const left = budgetMs - (timers.now() - start);
      const abort = typeof AbortController === 'undefined' ? null : new AbortController();
      const limit = abort ? timers.set(() => abort.abort(), Math.max(1, Math.min(attemptMs, left))) : null;
      const answer = await probe(fetchImpl, base, { signal: abort?.signal });
      if (limit !== null) timers.clear(limit);
      if (answer.status !== 'down') return answer;
      const pause = PROBE_BACKOFF[Math.min(attempt, PROBE_BACKOFF.length - 1)];
      if (timers.now() - start + pause >= budgetMs) return answer;
      await new Promise(done => timers.set(done, pause));
    }
  } finally {
    if (slow !== null) timers.clear(slow);
  }
}

const send = m => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };

// A page in the background says so: the server then sends it two race snapshots a second instead of thirty
// (a phone player who switches apps was sent the whole stream for the rest of the race).
if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('visibilitychange', () => send({ t: 'vis', hidden: document.hidden === true }));

function onMessage(raw) {
  let m; try { m = JSON.parse(typeof raw === 'string' ? raw : String(raw)); } catch { return; }
  if (m.t === 'welcome') {
    handlers.protocol?.(m.protocol, PROTOCOL);
    const lost = resuming && !m.resumed;          // back too late: the seat is gone, and the room with it
    resume = typeof m.resume === 'string' ? m.resume : null; resuming = false; tries = 0;
    publish(lost ? { id: m.id, room: null, error: 'Connexion au serveur perdue.' } : { id: m.id }); handlers.profile?.(m.profile ?? null, 0, 0, null); if (m.profile) send({ t: 'friends' });
  }
  else if (m.t === 'room') publish({ room: m.room, error: null });
  else if (m.t === 'error') publish({ error: m.msg, notice: null });
  else if (m.t === 'notice') publish({ notice: m.msg, error: null });
  else if (m.t === 'friends') publish({ friends: Array.isArray(m.list) ? m.list : [] });
  else if (m.t === 'invite') publish({ invite: { from: m.from, code: m.code } });
  else if (m.t === 'profile') handlers.profile?.(m.profile, m.gained || 0, m.coins || 0, m.bonus ?? null);
  else if (m.t === 'race') handlers.race?.(m);
  else if (m.t === 'snap') handlers.snap?.(m);
  else if (m.t === 'results') handlers.results?.(m);
  else if (m.t === 'kartJoin') handlers.kartJoin?.(m);
  else if (m.t === 'pong') handlers.pong?.(m);
}

/**
 * Open the connection (if none is open or opening) and introduce ourselves:
 * as the account behind `token`, or as a guest called `name`. On an open
 * connection it introduces us again, which is how logging in or out takes
 * effect without reconnecting.
 */
export function connect(url, name, token) {
  pendingName = name ?? pendingName;
  if (token !== undefined) pendingToken = token;
  const hello = () => send({ t: 'hello', name: pendingName, token: pendingToken || undefined, protocol: PROTOCOL, ...(resuming && resume ? { resume } : {}) });
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) { if (ws.readyState === 1) hello(); return; }
  if (!Transport) { publish({ status: 'closed', error: 'Pas de WebSocket dans ce navigateur.' }); return; }
  if (!resuming) publish({ status: 'connecting', error: null });
  lastUrl = url;
  const sock = new Transport(url); ws = sock;
  sock.onopen = () => { if (ws !== sock) return; publish({ status: 'open' }); hello(); if (typeof document !== 'undefined' && document.hidden) send({ t: 'vis', hidden: true }); };
  sock.onmessage = e => { if (ws === sock) onMessage(e.data); };
  sock.onclose = () => {
    if (ws !== sock) return; ws = null;
    // in a room: try to come back to the seat the server holds, a few times, before giving the room up
    if (view.room && resume && tries < BACKOFF.length) {
      resuming = true; publish({ status: 'reconnecting', error: null });
      retry = setTimeout(() => { retry = null; if (resuming && !ws) connect(lastUrl); }, BACKOFF[tries++]);
      return;
    }
    resuming = false;
    publish({ status: 'closed', room: null, friends: [], error: view.error ?? 'Connexion au serveur perdue.' });
  };
  sock.onerror = () => { if (ws === sock && !resuming) publish({ error: 'Serveur injoignable.' }); };
}

/** Close the connection and forget the room. */
export function disconnect() {
  const sock = ws; ws = null;
  if (retry) clearTimeout(retry); retry = null; resuming = false; resume = null; tries = 0;
  if (sock) try { sock.close(); } catch { /* already closed */ }
  publish({ status: 'idle', room: null, error: null, friends: [], invite: null, notice: null });
}

/** Whether the connection is open. */
export const isOpen = () => !!ws && ws.readyState === 1;

// `style` is the player's Garage edits: everyone in the room draws their kart with it.
export const createRoom = style => send({ t: 'create', style });
export const joinRoom = (code, style) => send({ t: 'join', code, style });
export const setMine = patch => send({ t: 'set', ...patch });
export const pickTrack = trackIdx => send({ t: 'track', trackIdx });
export const startNetRace = () => send({ t: 'start' });
export const leaveRoom = () => { send({ t: 'leave' }); publish({ room: null }); };
/** The admin enters room `code` as a god (DEC-030); the server refuses anyone else. */
export const godJoin = (code, style) => send({ t: 'godJoin', code, style });
/** The admin changes room `code` (or the room it is in, when null) at will: lobby or race commands (DEC-031). */
export const godCmd = (code, cmd) => send({ t: 'god', code: code ?? undefined, cmd });

export const requestFriends = () => send({ t: 'friends' });
export const addFriend = name => send({ t: 'friendAdd', name });
export const acceptFriend = id => send({ t: 'friendAccept', id });
export const removeFriend = id => send({ t: 'friendRemove', id });
export const inviteFriend = id => send({ t: 'invite', id });
/** Forget the invitation on screen (accepted or dismissed). */
export const clearInvite = () => publish({ invite: null });
/** Forget the last notice and error (a screen was left). */
export const clearMessages = () => publish({ notice: null, error: null });

/**
 * Controls for the predicted tick numbered `seq` (and every tick since the
 * last one sent: they shared the frame's controls), plus the running counts
 * of item and power presses (DEC-052).
 */
export const sendInput = (c, item, power, seq) => send({ t: 'input', seq, c, item, power });
/** A ping the server echoes at once: `n` numbers it, `at` is our clock when it left, so the echo gives the round trip. */
export const sendPing = (n, at) => send({ t: 'ping', n, at });
