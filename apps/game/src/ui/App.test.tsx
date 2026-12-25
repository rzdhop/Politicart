// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The screens call the engine through the store. The engine's rendering
// modules open a WebGL context at import, which jsdom cannot, so those are
// stubbed; the machine, the data and the custom store are the real ones.
// makeThumbs hands back placeholders at once and keeps the listener the store
// gives it; a test plays the portraits landing through that listener.
const portraits = vi.hoisted(() => ({ listener: null as ((urls: Record<string, string>, ready: Record<string, boolean>) => void) | null, launches: 0 }));
vi.mock('../engine/stagegate.js', () => ({
  hasPreview: () => false,
  launch: () => { portraits.launches++; return true; },
  makeThumbs: (listener?: (urls: Record<string, string>, ready: Record<string, boolean>) => void) => { portraits.listener = listener ?? null; return { victor: 'data:image/png;base64,placeholder' }; },
  setPreview: () => {},
  setPreviewFrame: () => {},
}));
vi.mock('../engine/race.js', () => ({
  startRace: vi.fn(),
}));
vi.mock('../engine/minimap.js', () => ({
  attachMinimap: vi.fn(),
}));
// The Politibox scene draws on the shared canvas; the timeline's phases are
// played here by hand through the onPhase the store hands it.
const box = vi.hoisted(() => ({ onPhase: null as ((name: string, index?: number) => void) | null, played: [] as unknown[], skips: 0 }));
vi.mock('../engine/boxgate.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../engine/boxgate.js')>()),
  loadBox: () => Promise.resolve({}),   // the Boutique fetches the Politibox's chunk ahead: not here
  playOpening: (drop: unknown, o: { onPhase?: (name: string, index?: number) => void } = {}) => { box.played.push(drop); box.onPhase = o.onPhase ?? null; box.onPhase?.('drop', 0); },
  skipOpening: () => { box.skips++; },
  stopOpening: () => {},
  renderLootbox: () => {},
}));
vi.mock('../engine/audio.js', () => {
  let muted = false;
  return { initAudio: () => {}, isMuted: () => muted, toggleMute: () => { muted = !muted; return muted; } };
});

import { setRoster } from '../engine/custom.js';
import { BASE, CHARACTERS, TRACKS } from '../engine/data.js';
import { pickGoals } from '../engine/goals.js';
import { builtinStyle } from '../engine/kartstyle.js';
import { resetMachine, transition, getState } from '../engine/machine.js';
import { setTransport } from '../engine/net.js';
import { G } from '../engine/state.js';
import { App } from './App';
import { hud } from './Hud';
import { loadGarage, myStyle, resetGarage } from '../engine/garage.js';
import { coinsForRace, GUEST_CARRY } from '../engine/catalog.js';
import { xpForRace } from '../engine/progress.js';
import { STREAM } from '../engine/prebuild.js';
import { loadRace } from '../engine/racegate.js';
import { startRace } from '../engine/race.js';
import { actions, getSnapshot, ownedOf, resetGuestPot } from './store';
import { setTouchMode } from '../touch';
import { TAGLINES } from './screens/TitleScreen';

/**
 * Every id the E2E suite addresses on the screens and the note. The
 * Workshop's ids exist only inside the admin's session, so they are listed
 * apart (ADMIN_IDS) and asserted under an admin profile.
 */
const CONTRACT_IDS = [
  's-title', 'b-play', 'b-poly', 'b-mute', 'b-help', 'title-stage',
  's-select', 'roster', 'showcase', 'showcase-stage', 'b-back1', 'b-garage', 'b-next1',
  's-garage', 'g-showcase-stage', 'g-body', 'g-accent', 'g-number', 'g-wheels-gold', 'g-spoiler-wing', 'g-pods-off', 'g-sticker-rosette', 'b-garage-reset', 'b-garage-back',
  'g-exhaust-turbine', 'g-underglow-rainbow', 'g-mast-pirate', 'g-nose-ram', 'g-skin-flames', 'g-trail-laser', 'g-trail-note',
  's-tracks', 'trackcards', 'b-back2', 'b-start',
  's-pause', 'b-resume', 'b-quit',
  's-results', 'r-title', 'r-sub', 'r-body', 'b-again', 'b-menu',
  'note',
];

/** The Workshop's contract ids, rendered only while the account is the admin's. */
const ADMIN_IDS = [
  'b-admin',
  's-admin', 'admin-chars', 'ad-files', 'ad-preview', 'admin-error', 'b-admin-reset', 'b-admin-save',
  'adm-name-victor', 'adm-title-victor', 'adm-quote-victor', 'adm-suit-victor', 'adm-kart-victor', 'adm-livery-victor', 'adm-livimg-victor',
  'adm-accent-victor', 'adm-number-victor', 'adm-wheels-victor-gold', 'adm-spoiler-victor-wing', 'adm-pods-victor-off', 'adm-sticker-victor-rosette',
  'adm-exhaust-victor-turbine', 'adm-underglow-victor-rainbow', 'adm-mast-victor-pirate', 'adm-nose-victor-ram', 'adm-skin-victor-flames', 'adm-trail-victor-laser',
  'b-dashboard', 's-dashboard', 'dash-status', 'dash-user-q', 'dash-ban-reason', 'dash-grant-amount', 'b-dash-search', 'b-dash-refresh', 'b-dash-back',
];

/** What the fake server's dashboard answers (dashboard.js). */
const DASH = {
  stats: { accounts: { total: 42, banned: 1, new7d: 3, online: 2 }, live: { connections: 3, guests: 1, rooms: 1, races: 0 }, races: { races: 7, finished: 6, solo: 12, byTrack: { 0: 7 }, recent: [{ at: 1, code: 'ABCD', trackIdx: 0, humans: 2, gods: 0, winner: 'Zoé', teams: [{ team: 'bleu', points: 10 }] }] }, top: [{ id: 'u-z', name: 'Zoé', xp: 500, level: 4 }] },
  users: { users: [{ id: 'u-z', name: 'Zoé', xp: 500, level: 4, coins: 1250, created: 1, seen: 2, banned: null, online: true, room: 'ABCD' }, { id: 'u-b', name: 'Banni', xp: 0, level: 1, coins: 0, created: 1, seen: null, banned: { at: 3, reason: 'triche' }, online: false, room: null }] },
  live: { connections: [{ id: 'c1', name: 'Zoé', userId: 'u-z', guest: false, admin: false, room: 'ABCD' }], rooms: [
    { code: 'ABCD', host: 'c1', trackIdx: 0, phase: 'lobby', since: null, race: null, players: [{ id: 'c1', name: 'Zoé', team: 'bleu', charId: 'victor', ready: false, god: false }] },
    { code: 'WXYZ', host: 'c2', trackIdx: 1, phase: 'race', since: 1, race: [{ slot: 0, name: 'Macaron', charId: 'victor', isAI: true, god: false }, { slot: 1, name: 'Yann', charId: 'gege', isAI: false, god: false }], players: [{ id: 'c2', name: 'Yann', team: 'rouge', charId: 'gege', ready: false, god: false }] },
  ] },
};

/** A socket that never opens: signing in connects to the game server, which is not there. */
class SilentSocket { readyState = 0; onopen = null; onmessage = null; onclose = null; onerror = null; send() {} close() {} constructor(_url: string) {} }

/** A socket a test opens and speaks through, for what only the game server pushes: the friend list. */
class OpenSocket {
  static last: OpenSocket | null = null;
  readyState = 0; sent: Array<Record<string, unknown>> = [];
  onopen?: () => void; onmessage?: (e: { data: string }) => void; onclose?: () => void; onerror?: () => void;
  constructor(public url: string) { OpenSocket.last = this; }
  send(s: string) { this.sent.push(JSON.parse(s)); }
  close() { this.readyState = 3; this.onclose?.(); }
  open() { this.readyState = 1; this.onopen?.(); }
  serve(m: unknown) { this.onmessage?.({ data: JSON.stringify(m) }); }
}

type Who = 'admin' | 'player';
type Owned = { chars: string[]; parts: string[]; trails: string[] };
const STARTER_IDS = ['victor', 'gege', 'maurice', 'capucine'];
const profileOf = (who: Who, o: { coins?: number; owned?: Owned; stats?: Record<string, unknown> } = {}) => ({
  id: who === 'admin' ? 'u-admin' : 'u-player', name: who === 'admin' ? 'rida' : 'Marianne', xp: 0, level: 1, xpInto: 0, xpNext: 120,
  reachable: [...STARTER_IDS, 'lucie'], unlocked: [...STARTER_IDS, ...(o.owned?.chars ?? [])], coins: o.coins ?? 0,
  owned: o.owned ?? { chars: [], parts: [], trails: [] }, stats: o.stats ?? { boxes: 1 },   // past the free first Politibox (catalog.js boxPrice), unless a test says otherwise
  ...(who === 'admin' ? { admin: true as const } : {}),
});

/** What the fake server answers GET /api/stats/friends with. */
const FRIEND_STATS = [{ id: 'u-z', name: 'Zoé', level: 4, stats: { races: 9, wins: 2, podiums: 5, bestLap: { elysee: 58.5 }, bestTime: { elysee: 181.25 } }, collection: { have: 3, total: 50, pct: 6 } }];

interface FakeOptions {
  /** The page is served by (or names) the game server; else the static build. */
  server?: boolean;
  /** This browser holds a saved token for this account. */
  who?: Who;
  /** GET /api/roster's answer. */
  roster?: unknown;
  /** Force an answer for PUT /api/admin/roster: [status, body], or 'offline'. */
  save?: [number, unknown] | 'offline';
  /** The account's politicoins (the fake server charges the catalogue's prices). */
  coins?: number;
  /** What the account owns beyond the commons. */
  owned?: Owned;
  /** The account's counters, as the server stores them. */
  stats?: Record<string, unknown>;
  /** What the next Politibox holds. */
  drop?: unknown;
  /** What the next bundle holds (five), instead of `drop` five times. */
  drops?: unknown[];
  /** What a solo race report pays (POST /api/progress): experience, politicoins, bonuses, and the level the profile comes back at. */
  progress?: { gained: number; coins: number; bonus: { daily: boolean; levelUp: boolean; levelUpCoins: number; capped?: boolean }; level?: number };
}

/**
 * A stand-in for the game server's HTTP API at the fetch boundary, so the
 * store and engine/account.js run for real. It answers the saved token with
 * its profile, echoes a saved roster back to the admin only, and records
 * every call.
 */
function fakeServer(o: FakeOptions = {}) {
  const state = {
    roster: o.roster ?? { chars: {}, ads: [] }, sessions: new Map<string, Who>(o.who ? [['tok-' + o.who, o.who]] : []),
    coins: o.coins ?? 0, owned: o.owned ?? { chars: [] as string[], parts: [] as string[], trails: [] as string[] },
  };
  const me = (who: Who, level?: number) => ({ ...profileOf(who, { coins: state.coins, owned: state.owned, stats: o.stats }), ...(level ? { level } : {}) });
  const calls: Array<{ url: string; method: string; body: unknown; auth?: string }> = [];
  const answer = (status: number, body?: unknown) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => { if (body === undefined) throw new Error('no body'); return body; },
  });
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    const auth = (init.headers as Record<string, string> | undefined)?.authorization;
    calls.push({ url, method, body, auth });
    if (!o.server) return answer(404);
    const who = auth ? state.sessions.get(auth.slice(7)) : undefined;
    if (url === './api/kr') return answer(200, { kr: 'server' });
    if (url === './api/roster') return answer(200, state.roster);
    // a sign-up opens the player's session; the guest's pot it carries is kept in `calls`
    if (url === './api/register') { state.sessions.set('tok-player', 'player'); return answer(200, { token: 'tok-player', profile: me('player') }); }
    if (url === './api/me') return who ? answer(200, { profile: me(who) }) : answer(401, { error: 'Session expirée.' });
    // The economy, priced like the catalogue (lucie 300, wheels:gold 400, a box 120); bodies never carry a price.
    if (url === './api/shop/char' || url === './api/shop/part' || url === './api/box/open') {
      if (!who) return answer(401, { error: 'Session expirée.' });
      const count = url === './api/box/open' ? ((body as { count?: number }).count ?? 1) : 1;
      const price = url === './api/box/open' ? (count === 5 ? 550 : 120) : url === './api/shop/char' ? ({ lucie: 300 } as Record<string, number>)[(body as { id: string }).id] ?? 9999 : 400;
      if (state.coins < price) return answer(402, { error: 'Pas assez de politicoins.' });
      state.coins -= price;
      if (url === './api/shop/char') state.owned.chars.push((body as { id: string }).id);
      if (url === './api/shop/part') state.owned.parts.push((body as { category: string; value: string }).category + ':' + (body as { value: string }).value);
      if (url === './api/box/open') {
        // the bundle answers `drops` (o.drops, or the one drop five times) and `drop`, the first, as the server does
        const one = (o.drop ?? { kind: 'coins', amount: 50 }) as { kind: string; amount?: number; refund?: number };
        const drops = (o.drops ?? Array.from({ length: count }, () => one)) as typeof one[];
        for (const d of drops) state.coins += d.amount ?? d.refund ?? 0;
        return answer(200, { profile: me(who), drop: drops[0], drops });
      }
      return answer(200, { profile: me(who), bought: {} });
    }
    if (url === './api/logout') { if (auth) state.sessions.delete(auth.slice(7)); return answer(200, {}); }
    if (url === './api/password') {
      if (!who) return answer(401, { error: 'Session expirée.' });
      if (body.current !== 'secret1') return answer(401, { error: 'Mot de passe actuel incorrect.' });
      state.sessions.delete(auth!.slice(7)); state.sessions.set('tok-new', who);
      return answer(200, { token: 'tok-new', profile: me(who) });
    }
    if (url === './api/progress') {
      if (!who) return answer(401, { error: 'Session expirée.' });
      const p = o.progress ?? { gained: 40, coins: 60, bonus: { daily: false, levelUp: false, levelUpCoins: 0 } };
      state.coins += p.coins;
      return answer(200, { profile: me(who, p.level), gained: p.gained, coins: p.coins, bonus: p.bonus });
    }
    if (url === './api/stats/friends') return who ? answer(200, { friends: FRIEND_STATS }) : answer(401, { error: 'Session expirée.' });
    if (url.startsWith('./api/admin/') && url !== './api/admin/roster') {
      if (who !== 'admin') return answer(401, { error: 'Réservé à l’administrateur : connectez-vous avec son compte.' });
      if (url === './api/admin/stats') return answer(200, DASH.stats);
      if (url.startsWith('./api/admin/users?') || url === './api/admin/users') return answer(200, DASH.users);
      if (url === './api/admin/live') return answer(200, DASH.live);
      if (url.startsWith('./api/admin/user?')) return answer(200, { user: DASH.users.users[0], owned: { chars: ['lucie'], parts: [], trails: [] }, stats: { races: 9, wins: 2 }, races: [] });
      if (url === './api/admin/grant' || url === './api/admin/revoke') return answer(200, { changed: true });
      if (url === './api/admin/coins') {
        const b = body as { id: string; amount: number };
        if (!Number.isSafeInteger(b.amount) || b.amount < 0 || b.amount > 100_000) return answer(400, { error: 'Un nombre entier de 0 à 100 000 politicoins.' });
        const u = DASH.users.users.find(x => x.id === b.id);
        return u ? answer(200, { user: { id: u.id, name: u.name, coins: u.coins + b.amount } }) : answer(404, { error: 'Compte inconnu.' });
      }
      return answer(200, {});
    }
    if (url === './api/admin/roster') {
      if (o.save === 'offline') throw new TypeError('Failed to fetch');
      if (o.save) return answer(o.save[0], o.save[1]);
      if (who !== 'admin') return answer(401, { error: 'Réservé à l’administrateur : connectez-vous avec son compte.' });
      state.roster = body;
      return answer(200, body);
    }
    return answer(404);
  });
  return { fetch, calls, state };
}

/** Let every pending request, and the renders that follow, settle. */
async function settle() {
  for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
  // a lazy screen's chunk (React.lazy in App.tsx) lands on a macrotask, not a microtask
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
}

/** Render the game as served by a fake server, after the store asked what it offers and restored the saved session. */
async function renderServed(o: FakeOptions) {
  const server = fakeServer(o);
  vi.stubGlobal('fetch', server.fetch);
  if (o.who) localStorage.setItem('politikart-account', JSON.stringify({ token: 'tok-' + o.who }));
  const view = render(<App />);
  await act(async () => { await actions.detectServer(); });
  await settle();
  return { ...view, server };
}

const $ = (container: HTMLElement, id: string) => container.querySelector('#' + id) as HTMLInputElement | null;
const pressed = (container: HTMLElement, id: string) => $(container, id)?.getAttribute('aria-pressed');
const disabled = (container: HTMLElement, id: string) => ($(container, id) as HTMLButtonElement | null)?.disabled;

// The race engine sits behind a gate the browser opens after the title (engine/racegate.js): opened here ahead, after the
// mocks above, so "C'est parti" starts the race in the same call, as it does in the browser once the chunk is there.
beforeAll(async () => { await loadRace(); });

beforeEach(() => {
  // resetMachine clears listeners too; the store re-subscribes when imported,
  // so import order matters: App (and thus the store) is imported above, and
  // we only ever reset to 'title' without clearing by going through transitions.
  while (getState() !== 'title') {
    const s = getState();
    transition(s === 'select' || s === 'admin' || s === 'paused' || s === 'results' || s === 'lobby' || s === 'account' || s === 'dashboard' || s === 'shop' ? 'title' : s === 'tracks' || s === 'garage' ? 'select' : s === 'lootbox' ? 'shop' : 'paused');
  }
  setTransport(SilentSocket);
});
afterEach(async () => {
  cleanup();
  // Back to the static build: no session, no server, the default cast.
  vi.stubGlobal('fetch', fakeServer().fetch);
  if (getSnapshot().account) actions.logOut();
  await act(async () => { await actions.detectServer(); });
  vi.unstubAllGlobals();
  setRoster({ chars: {}, ads: [] });
  resetGuestPot();
  localStorage.clear();
});

describe('the React screens', () => {
  it('render every element id the E2E suite drives', () => {
    const { container } = render(<App />);
    for (const id of CONTRACT_IDS) expect(container.querySelector('#' + id), '#' + id).not.toBeNull();
  });

  it('show only the title screen at the start, with the note visible and the HUD-less layout', () => {
    const { container } = render(<App />);
    const visible = [...container.querySelectorAll('section.screen')].filter(s => !(s as HTMLElement).hidden).map(s => s.id);
    expect(visible).toEqual(['s-title']);
    expect((container.querySelector('#note') as HTMLElement).hidden).toBe(false);
  });

  it('close the note from its × button, which keeps Enter from reaching the game\'s keys', () => {
    const { container } = render(<App />);
    const close = container.querySelector('#note #note-close') as HTMLButtonElement;
    expect(close.tagName).toBe('BUTTON');
    expect(close.type).toBe('button');
    expect(close.getAttribute('aria-label')).toBe('Masquer la note');
    const seen: string[] = [];
    const spy = (e: KeyboardEvent) => seen.push(e.key);
    window.addEventListener('keydown', spy);
    fireEvent.keyDown(close, { key: 'Enter', code: 'Enter' });
    fireEvent.keyDown(close, { key: ' ', code: 'Space' });
    window.removeEventListener('keydown', spy);
    expect(seen, 'game.js listens on window').toEqual([]);
    fireEvent.click(close);
    expect((container.querySelector('#note') as HTMLElement).hidden).toBe(true);
    expect(getState()).toBe('title');
  });

  it('follow the machine: play opens the roster with eleven tiles and the chosen candidate in the showcase', () => {
    const { container } = render(<App />);
    fireEvent.click(container.querySelector('#b-play')!);
    expect(getState()).toBe('select');
    expect((container.querySelector('#s-select') as HTMLElement).hidden).toBe(false);
    expect((container.querySelector('#s-title') as HTMLElement).hidden).toBe(true);
    expect(container.querySelectorAll('#roster .tile')).toHaveLength(CHARACTERS.length);
    expect(container.querySelectorAll('#roster .tile.sel')).toHaveLength(1);
    expect(container.querySelector('#showcase .big')?.textContent).toBe(CHARACTERS[0]!.name);
    expect(container.querySelectorAll('#showcase .stat')).toHaveLength(3);
    expect(container.querySelector('#showcase .powerbox')).not.toBeNull();
  });

  it('put the stage band in the showcase, the buttons and the drag hint under the roster, the tricolore over the heading', () => {
    const { container } = render(<App />);
    fireEvent.click(container.querySelector('#b-play')!);
    const band = container.querySelector('#showcase > #showcase-stage')!;
    expect(band.getAttribute('role')).toBe('img');
    expect(band.getAttribute('aria-label')).toBe('Le podium : glissez pour le faire pivoter');
    expect(band.nextElementSibling?.classList.contains('big')).toBe(true);          // first in the showcase, above the name
    for (const id of ['b-back1', 'b-garage', 'b-next1']) expect(container.querySelector('#roster .roster-foot #' + id), id).not.toBeNull();
    expect(container.querySelector('#roster .roster-foot .key-legend')?.textContent).toContain('choisir');
    expect(container.querySelector('#roster .roster-foot .stage-hint')?.textContent).toBe('Glissez sur la scène pour faire pivoter le podium.');
    expect(container.querySelector('#s-select .select-head > .tricolore + h2')).not.toBeNull();
    expect(container.querySelector('#g-showcase > #g-showcase-stage')?.getAttribute('aria-label')).toBe('Le podium : glissez pour le faire pivoter');
  });

  it('on a phone held sideways, put the heading, the tiles and the buttons in the column beside the pinned showcase, on the roster and in the Garage', () => {
    // only the short-landscape query matches: not wide, not a coarse pointer
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(max-height: 520px) and (orientation: landscape)', addEventListener() {}, removeEventListener() {} }));
    try {
      const { container } = render(<App />);
      fireEvent.click(container.querySelector('#b-play')!);
      // the select layout holds everything, so the sticky showcase's container is the whole scroll
      const side = container.querySelector('#s-select > .select-layout > .select-side')!;
      expect(side.nextElementSibling?.id).toBe('showcase');
      expect(side.querySelector(':scope > .select-head > .tricolore + h2')).not.toBeNull();
      expect(side.querySelector(':scope > #roster')).not.toBeNull();
      for (const id of ['b-back1', 'b-garage', 'b-next1']) expect(container.querySelector('#roster .roster-foot #' + id), id).not.toBeNull();
      expect(container.querySelector('#roster .roster-foot .stage-hint')).not.toBeNull();
      expect(container.querySelector('#roster .roster-foot .key-legend')).toBeNull();
      expect([...container.querySelector('#s-select')!.children].map(e => e.className)).toEqual(['select-layout']);
      const garage = container.querySelector('#s-garage > .select-layout > .select-side')!;
      expect(garage.nextElementSibling?.id).toBe('g-showcase');
      expect(garage.firstElementChild?.tagName).toBe('H2');
      for (const id of ['g-body', 'b-garage-reset', 'b-garage-back']) expect(garage.querySelector('#' + id), id).not.toBeNull();
      expect([...container.querySelector('#s-garage')!.children].map(e => e.className)).toEqual(['select-layout']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('show every tile pending on its placeholder, then ready as its portrait lands', () => {
    const { container } = render(<App />);
    fireEvent.click(container.querySelector('#b-play')!);
    const tiles = [...container.querySelectorAll('#roster .tile')];
    expect(tiles).toHaveLength(CHARACTERS.length);
    for (const t of tiles) { expect(t.getAttribute('data-portrait')).toBe('pending'); expect(t.classList.contains('pending')).toBe(true); }
    expect(tiles[0]!.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,placeholder');
    act(() => portraits.listener!({ victor: 'data:image/jpeg;base64,final' }, { victor: true }));
    expect(tiles[0]!.getAttribute('data-portrait')).toBe('ready');
    expect(tiles[0]!.classList.contains('pending')).toBe(false);
    expect(tiles[0]!.querySelector('img')?.getAttribute('src')).toBe('data:image/jpeg;base64,final');
    expect(tiles[1]!.getAttribute('data-portrait')).toBe('pending');
  });

  it('step through the roster with the arrow keys: across, a row down the column, wrapping, past locked tiles', () => {
    const { container } = render(<App />);
    fireEvent.click(container.querySelector('#b-play')!);
    const sel = () => [...container.querySelectorAll('#roster .tile')].findIndex(t => t.classList.contains('sel'));
    // a guest drives the four starters, the first row
    expect(sel()).toBe(0);
    act(() => actions.stepChar(1)); expect(sel()).toBe(1);
    act(() => actions.stepChar(-1)); act(() => actions.stepChar(-1)); expect(sel()).toBe(3);    // wraps round past the locked tiles
    act(() => actions.stepChar(4)); expect(sel()).toBe(3);                                   // the column below is locked: stays put
    act(() => actions.stepChar(-4)); expect(sel()).toBe(3);
    expect(G.charIdx).toBe(3);
  });

  it('select a candidate on click and keep the gold ring on exactly one tile', () => {
    const { container } = render(<App />);
    fireEvent.click(container.querySelector('#b-play')!);
    const tiles = container.querySelectorAll('#roster .tile');
    fireEvent.click(tiles[3]!);
    expect(tiles[3]!.classList.contains('sel')).toBe(true);
    expect(container.querySelectorAll('#roster .tile.sel')).toHaveLength(1);
    expect(container.querySelector('#showcase .big')?.textContent).toBe(CHARACTERS[3]!.name);
  });

  it('open the circuits within 100 ms of "Choisir le circuit →", then launch the kart behind them once, however often it is pressed', () => {
    const { container } = render(<App />);
    fireEvent.click(container.querySelector('#b-play')!);
    const tracks = container.querySelector('#s-tracks')!;
    expect(tracks.hasAttribute('hidden')).toBe(true);
    const before = portraits.launches, t0 = performance.now();
    fireEvent.click(container.querySelector('#b-next1')!);
    expect(tracks.hasAttribute('hidden')).toBe(false);
    expect(performance.now() - t0).toBeLessThanOrEqual(100);
    expect(container.querySelector('#s-select')!.hasAttribute('hidden')).toBe(true);
    expect(portraits.launches).toBe(before + 1);
    // a double click, or Enter mashed (game.js clicks #b-next1 for it): the roster is gone, nothing more happens, nothing throws
    fireEvent.click(container.querySelector('#b-next1')!);
    act(() => actions.toTracks());
    act(() => actions.toTracks());
    expect(getState()).toBe('tracks');
    expect(portraits.launches).toBe(before + 1);
    // back to the roster and on again: a new launch
    fireEvent.click(container.querySelector('#b-back2')!);
    expect(getState()).toBe('select');
    fireEvent.click(container.querySelector('#b-next1')!);
    expect(portraits.launches).toBe(before + 2);
  });

  it('render the three circuits as cards with a name, a description and a canvas', () => {
    const { container } = render(<App />);
    fireEvent.click(container.querySelector('#b-play')!);
    fireEvent.click(container.querySelector('#b-next1')!);
    expect(getState()).toBe('tracks');
    const cards = container.querySelectorAll('#trackcards .card');
    expect(cards).toHaveLength(TRACKS.length);
    expect(cards[0]!.querySelector('.name')?.textContent).toBe(TRACKS[0]!.name);
    expect(cards[0]!.querySelector('.desc')).not.toBeNull();
    expect(cards[0]!.querySelector('canvas')).not.toBeNull();
    fireEvent.click(cards[2]!);
    expect(cards[2]!.classList.contains('sel')).toBe(true);
    expect(container.querySelectorAll('#trackcards .card.sel')).toHaveLength(1);
  });

  it('give every circuit card its figures, its three layouts, its climates and a thumbnail frame on its way (stage 8)', () => {
    const { container } = render(<App />);
    fireEvent.click(container.querySelector('#b-play')!);
    fireEvent.click(container.querySelector('#b-next1')!);
    for (const t of TRACKS as unknown as { id: string; variants: { name: string }[]; climates: string[] }[]) {
      const card = container.querySelector('#track-card-' + t.id)!;
      expect(card, t.id).not.toBeNull();
      expect([...card.querySelectorAll('.track-chip .tc-label')].map(n => n.textContent)).toEqual(['Longueur', 'Dénivelé', 'Largeur', 'Tours']);
      expect(card.querySelector('.track-chip .tc-value')?.textContent).toMatch(/^\d+,\d km$/);
      expect([...card.querySelectorAll('.tl-name')].map(n => n.textContent)).toEqual(t.variants.map(v => v.name));
      expect(card.querySelectorAll('.track-climate')).toHaveLength(t.climates.length);
      // no renderer here: the outline stays up, the thumbnail still on its way (engine/thumbs.js runs from game.js's frame)
      expect(card.querySelector('.track-thumb')?.getAttribute('data-thumb')).toBe('pending');
      expect(card.querySelector('.track-thumb canvas')?.getAttribute('width')).toBe('320');
    }
    expect(container.querySelector('#track-card-elysee .track-chip:nth-child(2) .tc-value')?.textContent).toBe('20 m');   // the Élysée's climb, since its Faubourg rolls
  });

  it('flip the graphics and sound button labels', () => {
    const { container } = render(<App />);
    const poly = container.querySelector('#b-poly')!;
    const mute = container.querySelector('#b-mute')!;
    expect(poly.textContent).toContain('détaillés');
    fireEvent.click(poly);
    expect(poly.textContent).toContain('légers');
    expect(mute.textContent).toBe('Son : activé');
    fireEvent.click(mute);
    expect(mute.textContent).toBe('Son : coupé');
  });

  it('render the Workshop ids under an admin profile, the lazy screens included once their chunk lands', async () => {
    const { container } = await renderServed({ server: true, who: 'admin' });
    // the Workshop and the dashboard are React.lazy (DEC-055): their sections stand in with their ids from the first render
    expect(container.querySelector('#s-admin')).not.toBeNull();
    expect(container.querySelector('#s-dashboard')).not.toBeNull();
    fireEvent.click(container.querySelector('#b-admin')!);
    await waitFor(() => expect(container.querySelector('#admin-chars')).not.toBeNull(), { timeout: 5000 });   // the chunk's first load
    await settle();
    for (const id of ADMIN_IDS) expect(container.querySelector('#' + id), '#' + id).not.toBeNull();
  });

  it('take down the splash index.html painted before the scripts arrived, once mounted', () => {
    const splash = document.createElement('div'); splash.id = 'splash'; document.body.appendChild(splash);
    expect(document.getElementById('splash')).not.toBeNull();
    render(<App />);
    expect(document.getElementById('splash')).toBeNull();
  });

  // Changed with the admin gate (R-06 redefined): the Workshop is opened by an admin profile.
  it('build the workshop form with one card per candidate and the contract input ids', async () => {
    const { container } = await renderServed({ server: true, who: 'admin' });
    fireEvent.click(container.querySelector('#b-admin')!);
    expect(getState()).toBe('admin');
    expect(container.querySelectorAll('#admin-chars .card')).toHaveLength(CHARACTERS.length);
    const first = CHARACTERS[0]!.id;
    const name = container.querySelector('#adm-name-' + first) as HTMLInputElement;
    expect(name.value).toBe(CHARACTERS[0]!.name);
    expect(container.querySelector('#adm-title-' + first)).not.toBeNull();
    expect(container.querySelector('#adm-kart-' + first)).not.toBeNull();
    expect(container.querySelector('#ad-preview .disclaimer')).not.toBeNull();
  });

  // Changed with the admin gate (R-06 redefined): an admin profile, and the save goes to the server.
  it('go back to the title from the workshop on save, and report the save on the button', async () => {
    const { container } = await renderServed({ server: true, who: 'admin' });
    fireEvent.click(container.querySelector('#b-admin')!);
    fireEvent.click(container.querySelector('#b-admin-save')!);
    await settle();
    expect(getState()).toBe('title');
    expect(container.querySelector('#b-admin')?.textContent).toContain('enregistré');
  });

  it('open the Garage from the roster, apply a choice at once, reset it, and come back', () => {
    localStorage.clear();
    const { container } = render(<App />);
    fireEvent.click(container.querySelector('#b-play')!);
    const chosen = container.querySelector('#showcase .big')?.textContent;
    fireEvent.click(container.querySelector('#b-garage')!);
    expect(getState()).toBe('garage');
    expect((container.querySelector('#s-garage') as HTMLElement).hidden).toBe(false);
    expect(container.querySelector('#g-showcase .big')?.textContent).toBe(chosen);
    expect(container.querySelector('#g-wheels-classic')?.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(container.querySelector('#g-wheels-gold')!);
    expect(container.querySelector('#g-wheels-gold')?.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('#g-wheels-classic')?.getAttribute('aria-pressed')).toBe('false');
    expect(JSON.parse(localStorage.getItem('politikart-kart')!)).toEqual({ wheels: 'gold' });
    fireEvent.click(container.querySelector('#b-garage-reset')!);
    expect(container.querySelector('#g-wheels-classic')?.getAttribute('aria-pressed')).toBe('true');
    expect(localStorage.getItem('politikart-kart')).toBeNull();
    fireEvent.click(container.querySelector('#b-garage-back')!);
    expect(getState()).toBe('select');
  });
});

describe('the title screen (DEC-070)', () => {
  afterEach(() => { act(() => setTouchMode(false)); });

  it('is built around one hero « Jouer », the logo, a quip and the stage band with the candidate at the wheel', () => {
    const { container } = render(<App />);
    const title = $(container, 's-title')!;
    expect(title.querySelector('h1')?.textContent).toBe('POLITIKART');
    expect(title.querySelector('.title-logo .sub')?.textContent).toBe('Grand Prix de l’Hémicycle');
    expect(TAGLINES).toContain(title.querySelector('.tagline')?.textContent as (typeof TAGLINES)[number]);
    expect([...title.querySelectorAll('.hero-btn')].map(b => b.id)).toEqual(['b-play']);
    expect(title.querySelector('#b-play .hero-btn-label')?.textContent).toBe('Jouer');
    expect(title.querySelector('#b-play .hero-btn-hint')?.textContent).toBe('ou appuyez sur Entrée');
    // the band the stage frames the kart into (preview.js reads the visible screen's .showcase-stage)
    const band = $(container, 'title-stage')!;
    expect(band.classList.contains('showcase-stage')).toBe(true);
    expect(band.closest('.tl-stage')).not.toBeNull();
    expect(band.getAttribute('role')).toBe('img');
    expect(title.querySelector('.tl-caption')?.textContent).toBe('Au volant : ' + CHARACTERS[G.charIdx]!.name);
    // the old flat panel and its inline legend are gone; the parody notice stays
    expect(title.querySelector('.panel')).toBeNull();
    expect(title.querySelector('.controls')).toBeNull();
    expect(title.querySelector('.tl-footer .disclaimer')?.textContent).toContain('Parodie');
    fireEvent.click($(container, 'b-play')!);
    expect(getState()).toBe('select');
  });

  it('follows the chosen candidate in the caption', () => {
    const { container } = render(<App />);
    fireEvent.click($(container, 'b-play')!);
    act(() => { actions.selectChar(1); });
    act(() => { actions.toTitle(); });
    expect($(container, 's-title')!.querySelector('.tl-caption b')?.textContent).toBe(CHARACTERS[1]!.name);
  });

  it('keeps the settings as directly clickable chips in the corner strip', () => {
    const { container } = render(<App />);
    const strip = $(container, 's-title')!.querySelector('.tl-corner .settings-strip')!;
    expect(strip.getAttribute('role')).toBe('group');
    expect([...strip.querySelectorAll('.settings-chip')].map(b => b.id)).toEqual(['b-poly', 'b-mute', 'b-help']);
    // the detail level carries over from the tests before: read it, flip it, flip it back
    const poly = $(container, 'b-poly')!;
    const labels = { high: 'Graphismes : détaillés (ombres)', low: 'Graphismes : légers (low-poly)' };
    for (let n = 0; n < 2; n++) {
      const level = getSnapshot().poly;
      expect(poly.textContent).toBe(labels[level]);
      expect(poly.classList.contains('on')).toBe(level === 'high');
      fireEvent.click(poly);
      expect(getSnapshot().poly).not.toBe(level);
    }
    // the sound likewise: the label in words, the glyph and the gold well follow it
    const mute = $(container, 'b-mute')!;
    for (let n = 0; n < 2; n++) {
      const muted = getSnapshot().muted;
      expect(mute.textContent).toBe(muted ? 'Son : coupé' : 'Son : activé');
      expect(mute.querySelector('[data-glyph]')?.getAttribute('data-glyph')).toBe(muted ? 'mute' : 'sound');
      expect(mute.classList.contains('on')).toBe(!muted);
      fireEvent.click(mute);
      expect(getSnapshot().muted).toBe(!muted);
    }
  });

  it('opens the keyboard legend in the « Commandes » sheet, which Escape closes without starting a race', () => {
    const { container } = render(<App />);
    expect(container.querySelector('[role=dialog]')).toBeNull();
    const help = $(container, 'b-help')!;
    expect(help.getAttribute('aria-haspopup')).toBe('dialog');
    fireEvent.click(help);
    const sheet = $(container, 'help-sheet')!;
    expect(sheet.getAttribute('role')).toBe('dialog');
    expect(sheet.querySelector('.sheet-title')?.textContent).toBe('Commandes');
    expect(sheet.querySelector('.controls')?.textContent).toContain('accélérer');
    expect($(container, 'touch-legend')).toBeNull();
    // Enter on the sheet stays there: game.js reads Enter on the title as « Jouer »
    const seen: string[] = [];
    const spy = (e: KeyboardEvent) => seen.push(e.key);
    window.addEventListener('keydown', spy);
    fireEvent.keyDown(sheet, { key: 'Enter' });
    fireEvent.keyDown(sheet, { key: 'Escape' });
    window.removeEventListener('keydown', spy);
    expect(seen).toEqual([]);
    expect($(container, 'help-sheet')).toBeNull();
    expect(getState()).toBe('title');
  });

  it('shows the touch legend in the sheet in touch mode, and no keyboard hint on « Jouer »', () => {
    const { container } = render(<App />);
    act(() => setTouchMode(true));
    expect(container.querySelector('#b-play .hero-btn-hint')).toBeNull();
    expect($(container, 'touch-legend')).toBeNull();
    fireEvent.click($(container, 'b-help')!);
    expect($(container, 'touch-legend')?.textContent).toContain('accélère tout seul');
    fireEvent.click(container.querySelector('#help-sheet .sheet-close')!);
    expect($(container, 'touch-legend')).toBeNull();
  });

  it('offers the Garage alone among the destination cards on the static build', async () => {
    const { container } = await renderServed({ server: false });
    expect([...container.querySelectorAll('#s-title .menu-cards .menu-card')].map(c => c.id)).toEqual(['b-garage-title']);
    for (const id of ['b-multi', 'b-shop', 'b-account']) expect($(container, id), '#' + id).toBeNull();
    fireEvent.click($(container, 'b-garage-title')!);
    expect(getState()).toBe('garage');
    expect($(container, 'b-garage-back')?.textContent).toBe('Retour au menu');
    fireEvent.click($(container, 'b-garage-back')!);
    expect(getState()).toBe('title');
  });

  it('lays the game server\'s destinations out as cards: Multijoueur, Boutique with the balance, Compte with the pseudo, the level and the requests', async () => {
    setTransport(OpenSocket);
    const { container } = await renderServed({ server: true, who: 'player', coins: 1250 });
    const cards = [...container.querySelectorAll('#s-title .menu-cards .menu-card')];
    expect(cards.map(c => c.id)).toEqual(['b-garage-title', 'b-multi', 'b-shop', 'b-account']);
    expect(cards.map(c => c.querySelector('.mc-label')?.textContent)).toEqual(['Garage', 'Multijoueur', 'Boutique', 'Compte']);
    expect($(container, 'b-shop')!.querySelector('.mc-sub .coin-value')?.textContent).toBe((1250).toLocaleString('fr-FR'));
    expect($(container, 'b-account')!.querySelector('.mc-sub')?.textContent).toBe('Marianne · niv. 1');
    expect($(container, 'b-account')!.querySelector('.mc-badge')).toBeNull();
    act(() => { OpenSocket.last!.open(); });
    act(() => { OpenSocket.last!.serve({ t: 'friends', list: [{ id: 'u-y', name: 'Yann', level: 2, status: 'incoming', online: false, room: null }] }); });
    const badge = $(container, 'b-account')!.querySelector('.mc-badge')!;
    expect(badge.textContent).toBe('✉ 1');
    expect(badge.getAttribute('aria-label')).toBe('1 demande d’ami');
    fireEvent.click($(container, 'b-account')!);
    expect(getState()).toBe('account');
  });

  it('asks a visitor to sign in on the Compte card', async () => {
    const { container } = await renderServed({ server: true });
    expect($(container, 'b-account')!.querySelector('.mc-sub')?.textContent).toBe('se connecter');
    expect($(container, 'b-shop')!.querySelector('.coin-value')?.textContent).toBe('0');
  });

  it('puts the admin\'s entries in the corner strip as chips', async () => {
    const { container } = await renderServed({ server: true, who: 'admin' });
    expect([...container.querySelectorAll('#s-title .settings-strip .settings-chip')].map(b => b.id)).toEqual(['b-poly', 'b-mute', 'b-help', 'b-admin', 'b-dashboard']);
    expect($(container, 'b-admin')!.textContent).toBe('Atelier (admin)');
    expect($(container, 'b-dashboard')!.textContent).toBe('Tableau de bord (admin)');
  });
});

describe('the Workshop gate', () => {
  it('is absent from the static build, which plays the default cast: the roster asked for beside the probe is dropped', async () => {
    const { container, server } = await renderServed({ server: false });
    for (const id of ['b-admin', 's-admin']) expect($(container, id), '#' + id).toBeNull();
    expect(server.calls.map(c => c.url).sort()).toEqual(['./api/kr', './api/roster']);
    expect(CHARACTERS[0]!.name).toBe(BASE[0]!.name);
  });

  it('is not offered to a visitor or a normal account on the game server', async () => {
    const visitor = await renderServed({ server: true });
    expect($(visitor.container, 'b-account')).not.toBeNull();
    for (const id of ['b-admin', 's-admin']) expect($(visitor.container, id), '#' + id).toBeNull();
    cleanup();
    const player = await renderServed({ server: true, who: 'player' });
    expect($(player.container, 'b-account')?.textContent).toContain('Marianne');
    for (const id of ['b-admin', 's-admin']) expect($(player.container, id), '#' + id).toBeNull();
    actions.openAdmin();
    expect(getState()).toBe('title');
  });

  it('goes with a logout', async () => {
    const { container } = await renderServed({ server: true, who: 'admin' });
    expect($(container, 'b-admin')).not.toBeNull();
    act(() => { actions.logOut(); });
    expect($(container, 'b-admin')).toBeNull();
    expect($(container, 's-admin')).toBeNull();
    actions.openAdmin();
    expect(getState()).toBe('title');
  });

  it('plays the cast the server holds, kart defaults included, which the Garage shows as the default', async () => {
    const roster = { chars: { victor: { name: 'Jean Serveur', style: { wheels: 'gold' } } }, ads: [] };
    const { container } = await renderServed({ server: true, roster });
    expect(CHARACTERS[0]!.name).toBe('Jean Serveur');
    fireEvent.click($(container, 'b-play')!);
    expect($(container, 'roster')?.textContent).toContain('Jean Serveur');
    fireEvent.click(container.querySelectorAll('#roster .tile')[0]!);
    fireEvent.click($(container, 'b-garage')!);
    expect(pressed(container, 'g-wheels-gold')).toBe('true');
  });
});

describe('the Workshop (admin profile)', () => {
  it('sends the edits and kart defaults with the token, then plays what the server stored', async () => {
    const { container, server } = await renderServed({ server: true, who: 'admin' });
    fireEvent.click($(container, 'b-admin')!);
    expect(pressed(container, 'adm-wheels-victor-classic')).toBe('true');
    fireEvent.change($(container, 'adm-name-victor')!, { target: { value: 'Jean Atelier' } });
    fireEvent.click($(container, 'adm-wheels-victor-gold')!);
    fireEvent.click($(container, 'adm-pods-victor-off')!);
    fireEvent.change($(container, 'adm-number-victor')!, { target: { value: '12' } });
    expect(pressed(container, 'adm-wheels-victor-gold')).toBe('true');
    // Nothing reaches the game before the server accepts it.
    expect(CHARACTERS[0]!.name).toBe(BASE[0]!.name);

    fireEvent.click($(container, 'b-admin-save')!);
    await settle();
    const put = server.calls.find(c => c.url === './api/admin/roster')!;
    expect(put.method).toBe('PUT');
    expect(put.auth).toBe('Bearer tok-admin');
    expect((put.body as { chars: Record<string, unknown> }).chars.victor).toEqual({ name: 'Jean Atelier', style: { wheels: 'gold', pods: false, number: 12 } });
    expect(getState()).toBe('title');
    expect(getSnapshot().adminStatus).toBe('saved');
    expect(CHARACTERS[0]!.name).toBe('Jean Atelier');
    // Read back after the save, as every new player gets it.
    expect(server.calls.filter(c => c.url === './api/roster')).toHaveLength(2);

    // Reopened, the form shows what the server stored.
    fireEvent.click($(container, 'b-admin')!);
    expect($(container, 'adm-name-victor')?.value).toBe('Jean Atelier');
    expect($(container, 'adm-number-victor')?.value).toBe('12');
  });

  it('stays open with the server message, naming the field, on a 400', async () => {
    const { container } = await renderServed({ server: true, who: 'admin', save: [400, { error: '28 caractères au plus.', field: 'chars.victor.name' }] });
    fireEvent.click($(container, 'b-admin')!);
    expect(($(container, 'admin-error') as HTMLElement).hidden).toBe(true);
    fireEvent.click($(container, 'b-admin-save')!);
    await settle();
    expect(getState()).toBe('admin');
    expect(($(container, 'admin-error') as HTMLElement).hidden).toBe(false);
    expect($(container, 'admin-error')?.textContent).toBe('chars.victor.name : 28 caractères au plus.');
    expect($(container, 'admin-error')?.getAttribute('role')).toBe('alert');
    expect($(container, 'b-admin-save')?.hasAttribute('disabled')).toBe(false);
  });

  it.each([
    ['too large', [413, { error: 'Distribution trop lourde (10 Mo au plus).' }] as [number, unknown], 'Distribution trop lourde (10 Mo au plus).'],
    ['unreachable', 'offline' as const, 'Serveur injoignable.'],
  ])('shows the error when the server is %s', async (_label, save, message) => {
    const { container } = await renderServed({ server: true, who: 'admin', save });
    fireEvent.click($(container, 'b-admin')!);
    fireEvent.click($(container, 'b-admin-save')!);
    await settle();
    expect(getState()).toBe('admin');
    expect($(container, 'admin-error')?.textContent).toBe(message);
    expect(CHARACTERS[0]!.name).toBe(BASE[0]!.name);
  });

  it('on a 401 drops the token, closes the Workshop and opens Compte, the draft kept for the next login', async () => {
    const { container, server } = await renderServed({ server: true, who: 'admin' });
    fireEvent.click($(container, 'b-admin')!);
    fireEvent.change($(container, 'adm-name-victor')!, { target: { value: 'Brouillon' } });
    server.state.sessions.clear();                    // the server forgot the session
    fireEvent.click($(container, 'b-admin-save')!);
    await settle();
    expect(getState()).toBe('account');
    expect(getSnapshot().account).toBeNull();
    expect(localStorage.getItem('politikart-account')).toBeNull();
    expect($(container, 'acc-error')?.textContent).toContain('Session expirée');
    expect($(container, 's-admin')).toBeNull();
    expect($(container, 'b-admin')).toBeNull();

    // Logged in again (a fresh token restored), the Workshop reopens on the same draft.
    server.state.sessions.set('tok-admin', 'admin');
    localStorage.setItem('politikart-account', JSON.stringify({ token: 'tok-admin' }));
    act(() => { actions.closeAccount(); });
    await act(async () => { await actions.detectServer(); });
    await settle();
    fireEvent.click($(container, 'b-admin')!);
    expect($(container, 'adm-name-victor')?.value).toBe('Brouillon');
  });

  it('resets the form to the default cast in memory only, until it is saved', async () => {
    const roster = { chars: { victor: { name: 'Jean Serveur', style: { wheels: 'gold' } } }, ads: [] };
    const { container, server } = await renderServed({ server: true, who: 'admin', roster });
    fireEvent.click($(container, 'b-admin')!);
    expect($(container, 'adm-name-victor')?.value).toBe('Jean Serveur');
    expect(pressed(container, 'adm-wheels-victor-gold')).toBe('true');
    const before = server.calls.length;
    fireEvent.click($(container, 'b-admin-reset')!);
    expect($(container, 'adm-name-victor')?.value).toBe(BASE[0]!.name);
    expect(pressed(container, 'adm-wheels-victor-classic')).toBe('true');
    expect(server.calls.length).toBe(before);
    expect(CHARACTERS[0]!.name).toBe('Jean Serveur');
    fireEvent.click($(container, 'b-admin-save')!);
    await settle();
    expect(server.state.roster).toEqual({ chars: {}, ads: [] });
    expect(CHARACTERS[0]!.name).toBe(BASE[0]!.name);
  });

  it('shows three sections behind tabs, keeping all three mounted', async () => {
    const { container } = await renderServed({ server: true, who: 'admin' });
    fireEvent.click($(container, 'b-admin')!);
    const shown = () => ['chars', 'game', 'ads'].filter(k => !($(container, 'adm-panel-' + k) as HTMLElement).hidden);
    expect([...container.querySelectorAll('#s-admin [role=tab]')].map(t => t.textContent)).toEqual(['Candidat·es', 'Réglages du jeu', 'Affiches']);
    expect(shown()).toEqual(['chars']);
    fireEvent.click($(container, 'adm-tab-game')!);
    expect(shown()).toEqual(['game']);
    expect($(container, 'adm-tab-game')?.getAttribute('aria-selected')).toBe('true');
    fireEvent.click($(container, 'adm-tab-ads')!);
    expect(shown()).toEqual(['ads']);
    expect($(container, 'ad-files')).not.toBeNull();
    for (const id of ['admin-chars', 'admin-game', 'ad-preview', 'b-admin-export', 'b-admin-import', 'adm-import-file']) expect($(container, id), '#' + id).not.toBeNull();
  }, 20_000);

  it('folds every candidate’s card, opens one on its head, and filters them by name', async () => {
    const { container } = await renderServed({ server: true, who: 'admin', roster: { chars: { gege: { name: 'Philippe Daiquiri' } }, ads: [] } });
    fireEvent.click($(container, 'b-admin')!);
    const body = (id: string) => $(container, 'adm-body-' + id) as HTMLElement;
    expect(CHARACTERS.every(c => body(c.id).hidden)).toBe(true);
    const head = $(container, 'adm-open-victor')!;
    expect(head.getAttribute('aria-expanded')).toBe('false');
    expect(head.textContent).toContain(BASE[0]!.name);
    expect(head.textContent).toContain(CHARACTERS[0]!.power.name);
    expect(head.querySelector('.card-toggle-mark')).toBeNull();
    expect($(container, 'adm-open-gege')!.querySelector('.card-toggle-mark')?.textContent).toBe('modifié');   // the roster holds an edit for it
    fireEvent.click(head);
    expect(head.getAttribute('aria-expanded')).toBe('true');
    expect(body('victor').hidden).toBe(false);
    expect(body('gege').hidden).toBe(true);
    fireEvent.change($(container, 'adm-name-victor')!, { target: { value: 'Jean Plié' } });
    expect(head.querySelector('.card-toggle-mark')?.textContent).toBe('modifié');
    fireEvent.click(head);
    expect(body('victor').hidden).toBe(true);
    expect($(container, 'adm-name-victor')?.value).toBe('Jean Plié');      // folded, not forgotten

    const cards = () => [...container.querySelectorAll('#admin-chars .card')] as HTMLElement[];
    const visible = () => cards().filter(c => !c.hidden).map(c => c.querySelector('.card-toggle')!.id.replace('adm-open-', ''));
    expect(visible()).toHaveLength(CHARACTERS.length);
    fireEvent.change($(container, 'adm-search')!, { target: { value: '  MELECHE ' } });   // case and accents do not matter
    expect(visible()).toEqual(['lulu']);
    expect(cards()).toHaveLength(CHARACTERS.length);                        // hidden, still there
    fireEvent.change($(container, 'adm-search')!, { target: { value: 'daiquiri' } });    // the edited name is searched too
    expect(visible()).toEqual(['gege']);
    fireEvent.change($(container, 'adm-search')!, { target: { value: 'mégaphone' } });   // and the power
    expect(visible()).toEqual(['lulu']);
    expect(($(container, 'adm-search-empty') as HTMLElement).hidden).toBe(true);
    fireEvent.change($(container, 'adm-search')!, { target: { value: 'zzz' } });
    expect(visible()).toEqual([]);
    expect(($(container, 'adm-search-empty') as HTMLElement).hidden).toBe(false);
    fireEvent.change($(container, 'adm-search')!, { target: { value: '' } });
    expect(visible()).toHaveLength(CHARACTERS.length);
  }, 20_000);

  it('tunes a candidate’s stats and cooldown, saves only what differs, and drives with them', async () => {
    const { container, server } = await renderServed({ server: true, who: 'admin' });
    fireEvent.click($(container, 'b-admin')!);
    const speed = $(container, 'adm-stat-speed-victor') as HTMLInputElement;
    expect([speed.type, speed.min, speed.max, speed.step]).toEqual(['range', '0.6', '1.6', '0.01']);
    for (const key of ['speed', 'accel', 'handling', 'weight'] as const) expect(Number(($(container, 'adm-stat-' + key + '-victor') as HTMLInputElement).value)).toBe(BASE[0]!.stats[key]);
    const reset = $(container, 'adm-tuning-reset-victor') as unknown as HTMLButtonElement;
    expect(reset.textContent).toBe('Valeurs d’origine');
    expect(reset.disabled).toBe(true);
    fireEvent.change(speed, { target: { value: '1.4' } });
    fireEvent.change($(container, 'adm-stat-weight-victor')!, { target: { value: '0.7' } });
    fireEvent.change($(container, 'adm-stat-weight-victor')!, { target: { value: String(BASE[0]!.stats.weight) } });   // put back: dropped
    fireEvent.change($(container, 'adm-cd-victor')!, { target: { value: '0.5' } });
    expect(speed.closest('.slider')?.querySelector('.slider-value')?.textContent).toBe('1,40');
    expect($(container, 'adm-cd-victor')!.closest('.slider')?.querySelector('.slider-value')?.textContent).toBe('×0,5 · 12 s');
    expect(reset.disabled).toBe(false);
    expect(CHARACTERS[0]!.stats.speed).toBe(BASE[0]!.stats.speed);         // nothing before the save

    fireEvent.click($(container, 'b-admin-save')!);
    await settle();
    const put = server.calls.find(c => c.url === './api/admin/roster')!;
    expect((put.body as { chars: Record<string, unknown> }).chars.victor).toEqual({ stats: { speed: 1.4 }, cdMult: 0.5 });
    expect(CHARACTERS[0]!.stats).toEqual({ ...BASE[0]!.stats, speed: 1.4 });
    expect((CHARACTERS[0] as { cdMult?: number }).cdMult).toBe(0.5);

    // Reopened, the sliders show what was stored; "Valeurs d’origine" drops both.
    fireEvent.click($(container, 'b-admin')!);
    expect(($(container, 'adm-stat-speed-victor') as HTMLInputElement).value).toBe('1.4');
    expect(($(container, 'adm-cd-victor') as HTMLInputElement).value).toBe('0.5');
    fireEvent.click($(container, 'adm-tuning-reset-victor')!);
    expect(($(container, 'adm-stat-speed-victor') as HTMLInputElement).value).toBe(String(BASE[0]!.stats.speed));
    expect(($(container, 'adm-cd-victor') as HTMLInputElement).value).toBe('1');
    fireEvent.click($(container, 'b-admin-save')!);
    await settle();
    expect(server.state.roster).toEqual({ chars: {}, ads: [] });
    expect(CHARACTERS[0]!.stats).toEqual(BASE[0]!.stats);
    expect((CHARACTERS[0] as { cdMult?: number }).cdMult).toBe(1);
  }, 20_000);

  it('sets the announcement and the multipliers with a live preview, and the title shows them to everyone', async () => {
    const { container, server } = await renderServed({ server: true, who: 'admin' });
    expect($(container, 'title-announce')).toBeNull();                      // nothing to say by default
    fireEvent.click($(container, 'b-admin')!);
    fireEvent.click($(container, 'adm-tab-game')!);
    const preview = () => $(container, 'adm-announce-preview')!.textContent;
    expect(preview()).toBe('Aucune annonce : rien ne s’affiche.');
    const field = $(container, 'adm-announce') as HTMLInputElement;
    expect(field.maxLength).toBe(140);
    fireEvent.change(field, { target: { value: 'Week-end <b>de</b> campagne' } });
    expect(preview()).toBe('Week-end <b>de</b> campagne');
    expect($(container, 'adm-announce-preview')!.querySelector('b')).toBeNull();   // text, never markup
    fireEvent.click($(container, 'adm-xp-mult-2')!);
    expect(pressed(container, 'adm-xp-mult-2')).toBe('true');
    expect(($(container, 'adm-xp-mult') as HTMLInputElement).value).toBe('2');
    fireEvent.change($(container, 'adm-coin-mult')!, { target: { value: '1.5' } });
    expect(pressed(container, 'adm-coin-mult-1_5')).toBe('true');
    expect(preview()).toBe('Week-end <b>de</b> campagne — XP ×2 · Politicoins ×1,5');
    fireEvent.click($(container, 'adm-coin-mult-1')!);                       // back to the default: left out
    expect(preview()).toBe('Week-end <b>de</b> campagne — XP ×2');

    fireEvent.click($(container, 'b-admin-save')!);
    await settle();
    const put = server.calls.find(c => c.url === './api/admin/roster')!;
    expect((put.body as { game?: unknown }).game).toEqual({ announce: 'Week-end <b>de</b> campagne', xpMult: 2 });
    // the client cleans what it shows, as the server cleans what it stores
    const banner = $(container, 'title-announce')!;
    expect(banner.textContent).toBe('Week-end bde/b campagne — XP ×2');
    expect(banner.querySelector('b')).toBeNull();
    expect(banner.closest('.tl-brand')).not.toBeNull();

    // Reopened, the settings show; "Réinitialiser" empties them and a save removes the banner.
    fireEvent.click($(container, 'b-admin')!);
    expect(($(container, 'adm-xp-mult') as HTMLInputElement).value).toBe('2');
    fireEvent.click($(container, 'b-admin-reset')!);
    expect(($(container, 'adm-announce') as HTMLInputElement).value).toBe('');
    expect(($(container, 'adm-xp-mult') as HTMLInputElement).value).toBe('1');
    fireEvent.click($(container, 'b-admin-save')!);
    await settle();
    expect(server.state.roster).toEqual({ chars: {}, ads: [] });
    expect($(container, 'title-announce')).toBeNull();
  }, 20_000);

  it('announces a multiplier alone when the admin wrote nothing', async () => {
    const { container } = await renderServed({ server: true, who: 'player', roster: { chars: {}, ads: [], game: { coinMult: 3 } } });
    expect($(container, 'title-announce')?.textContent).toBe('Politicoins ×3');
    expect($(container, 'title-announce')?.getAttribute('role')).toBe('status');
  });

  it('imports an exported draft into the form, cleaned, and refuses a file that is not one', async () => {
    const { container, server } = await renderServed({ server: true, who: 'admin', roster: { chars: { gege: { name: 'Avant' } }, ads: [] } });
    fireEvent.click($(container, 'b-admin')!);
    const before = server.calls.length;
    act(() => actions.importAdmin(JSON.stringify({
      chars: { victor: { name: 'Jean Importé', stats: { speed: 9, accel: 1.25 }, cdMult: 0.75, power: 'x' }, nobody: { name: 'X' } },
      ads: [], game: { announce: 'Importée', xpMult: 99 },
    })));
    expect(($(container, 'admin-error') as HTMLElement).hidden).toBe(true);
    expect($(container, 'adm-name-victor')?.value).toBe('Jean Importé');
    expect(($(container, 'adm-stat-speed-victor') as HTMLInputElement).value).toBe('1.6');   // held to the range
    expect(($(container, 'adm-stat-accel-victor') as HTMLInputElement).value).toBe('1.25');
    expect(($(container, 'adm-cd-victor') as HTMLInputElement).value).toBe('0.75');
    expect($(container, 'adm-name-gege')?.value).toBe(BASE[1]!.name);        // the draft is replaced, not merged
    expect(($(container, 'adm-announce') as HTMLInputElement).value).toBe('Importée');
    expect(($(container, 'adm-xp-mult') as HTMLInputElement).value).toBe('5');
    expect(server.calls.length).toBe(before);                               // nothing sent before "Enregistrer"
    expect(CHARACTERS[0]!.name).toBe(BASE[0]!.name);

    for (const bad of ['{ not json', '[]', '42', 'null', '{"kr":"server"}']) {
      act(() => actions.importAdmin(bad));
      expect($(container, 'admin-error')?.textContent, bad).toBe('Fichier illisible : choisissez un fichier exporté depuis l’Atelier.');
      expect($(container, 'adm-name-victor')?.value).toBe('Jean Importé');  // the draft is kept
    }
  }, 20_000);

  it('exports the draft as a JSON file', async () => {
    const { container } = await renderServed({ server: true, who: 'admin', roster: { chars: { victor: { name: 'Jean Export' } }, ads: [], game: { xpMult: 2 } } });
    fireEvent.click($(container, 'b-admin')!);
    const blobs: Blob[] = [];
    const create = vi.fn((b: Blob) => { blobs.push(b); return 'blob:kr'; }), revoke = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
    const clicked: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicked.push(this.download); });
    fireEvent.click($(container, 'b-admin-export')!);
    expect(clicked).toEqual(['politikart-atelier.json']);
    expect(revoke).toHaveBeenCalledWith('blob:kr');
    expect(blobs[0]!.type).toBe('application/json');
    expect(JSON.parse(await blobs[0]!.text())).toEqual({ chars: { victor: { name: 'Jean Export' } }, ads: [], game: { xpMult: 2 } });
    click.mockRestore();
  }, 20_000);
});

/** Every id the E2E suite addresses on the HUD, and where the contract puts it. */
const HUD_IDS: Array<[string, string]> = [
  ['hud', 'DIV'], ['h-pos', 'DIV'], ['h-lap', 'DIV'], ['h-time', 'DIV'], ['minimap', 'CANVAS'],
  ['h-item', 'DIV'], ['h-power', 'DIV'], ['h-pname', 'DIV'], ['h-pbar', 'I'], ['h-pkey', 'DIV'], ['h-hint', 'DIV'],
  ['h-speed', 'SPAN'], ['h-drift', 'I'], ['h-center', 'DIV'], ['h-toast', 'DIV'], ['h-wrong', 'DIV'], ['h-net', 'DIV'], ['hud-layout', 'DIV'],
];

describe('the HUD', () => {
  it('renders every contract id on the element the original markup put it on', () => {
    const { container } = render(<App />);
    for (const [id, tag] of HUD_IDS) {
      const el = container.querySelector('#' + id);
      expect(el, '#' + id).not.toBeNull();
      expect(el!.tagName, '#' + id).toBe(tag);
    }
    expect(container.querySelector('#h-item .nm')?.textContent).toBe('aucun objet');
    expect(container.querySelector('#h-speed')?.textContent).toBe('0');
    expect(container.querySelector('#h-net')?.textContent).toBe('');          // solo play: no connection to show
    expect((container.querySelector('#h-net') as HTMLElement).hidden).toBe(true);
    expect((container.querySelector('#hud-layout') as HTMLElement).hidden).toBe(true);   // shown at the countdown and in the pause only
  });

  it('is hidden on the menus and registers every handle for the frame writer', () => {
    const { container } = render(<App />);
    expect((container.querySelector('#hud') as HTMLElement).hidden).toBe(true);
    expect((container.querySelector('#h-wrong') as HTMLElement).hidden).toBe(true);
    for (const key of Object.keys(hud) as Array<keyof typeof hud>) expect(hud[key], key).not.toBeNull();
  });

  it('writes through the handles without a React render: the DOM changes, the props do not', () => {
    const { container } = render(<App />);
    hud.speed!.setValue(123.4);
    hud.pos!.setPosition(1);
    hud.lap!.setText('TOUR 2/3');
    hud.item!.setItem({ icon: '⚡', label: '49.3', filled: true });
    hud.power!.setReady(true);
    hud.power!.setKeyHint('F · PRÊT !');
    hud.drift!.setValue(0.5);
    hud.wrong!.setVisible(true);
    hud.toast!.show('FIGURE !');
    hud.center!.setText('PARTEZ !');
    hud.net!.setLatency({ rtt: 48, delay: 100 });
    expect(container.querySelector('#h-net')?.textContent).toBe('ping 48 ms · délai 100 ms');
    expect((container.querySelector('#h-net') as HTMLElement).dataset.quality).toBe('good');
    expect((container.querySelector('#h-net') as HTMLElement).hidden).toBe(false);
    hud.layout!.setName('Jour de manif');
    hud.layout!.setVisible(true);
    expect(container.querySelector('#hud-layout .lr-name')?.textContent).toBe('Jour de manif');
    expect((container.querySelector('#hud-layout') as HTMLElement).hidden).toBe(false);
    expect(container.querySelector('#h-speed')?.textContent).toBe('123');
    expect(container.querySelector('#h-pos')?.textContent).toBe('1er');
    expect(container.querySelector('#h-lap')?.textContent).toBe('TOUR 2/3');
    expect(container.querySelector('#h-item')?.classList.contains('has')).toBe(true);
    expect(container.querySelector('#h-item .nm')?.textContent).toBe('49.3');
    expect(container.querySelector('#h-power')?.classList.contains('ready')).toBe(true);
    expect(container.querySelector('#h-pkey')?.textContent).toBe('F · PRÊT !');
    expect((container.querySelector('#h-drift') as HTMLElement).style.width).toBe('50%');
    expect((container.querySelector('#h-wrong') as HTMLElement).hidden).toBe(false);
    expect(container.querySelector('#h-toast')?.classList.contains('on')).toBe(true);
    expect(container.querySelector('#h-center')?.textContent).toBe('PARTEZ !');
  });
});

describe('the admin dashboard (DEC-030)', () => {
  it('is offered to the admin only, loads the figures, the users, the rooms, and bans with the typed reason', async () => {
    const { container, server } = await renderServed({ server: true, who: 'admin' });
    fireEvent.click($(container, 'b-dashboard')!);
    expect(getState()).toBe('dashboard');
    await settle();
    expect($(container, 's-dashboard')!.hidden).toBe(false);
    expect($(container, 'dash-fig-accounts')!.textContent).toContain('42');
    expect($(container, 'dash-fig-races')!.textContent).toContain('12 solo');
    expect(container.querySelectorAll('#dash-users tr')).toHaveLength(2);
    expect($(container, 'dash-users')!.textContent).toContain('triche');
    expect(container.querySelectorAll('#dash-rooms tr')).toHaveLength(2);
    expect($(container, 'b-dash-god-ABCD')).not.toBeNull();
    expect($(container, 'dash-top')!.textContent).toContain('Zoé');
    expect($(container, 'dash-recent')!.textContent).toContain('Zoé');

    fireEvent.change($(container, 'dash-ban-reason')!, { target: { value: 'spam' } });
    fireEvent.click($(container, 'b-dash-ban-u-z')!);
    await settle();
    const ban = server.calls.find(c => c.url === './api/admin/users/ban');
    expect(ban).toMatchObject({ method: 'POST', body: { id: 'u-z', reason: 'spam' }, auth: 'Bearer tok-admin' });
    expect($(container, 'b-dash-unban-u-b')).not.toBeNull();

    fireEvent.change($(container, 'dash-user-q')!, { target: { value: 'zo' } });
    fireEvent.click($(container, 'b-dash-search')!);
    await settle();
    expect(server.calls.some(c => c.url === './api/admin/users?q=zo')).toBe(true);

    fireEvent.click($(container, 'b-dash-back')!);
    expect(getState()).toBe('title');
  });

  it('controls any room from afar: a lobby is started and its players moved, a race gets the god console (DEC-031)', async () => {
    const { container, server } = await renderServed({ server: true, who: 'admin' });
    fireEvent.click($(container, 'b-dashboard')!);
    await settle();
    fireEvent.click($(container, 'b-dash-manage-ABCD')!);
    expect($(container, 'dash-control-ABCD')).not.toBeNull();
    fireEvent.click($(container, 'b-dash-move-c1')!);
    fireEvent.click($(container, 'b-dash-start-ABCD')!);
    await settle();
    const commands = server.calls.filter(c => c.url === './api/admin/rooms/command').map(c => c.body);
    expect(commands).toEqual([{ code: 'ABCD', cmd: { cmd: 'team', id: 'c1', team: 'rouge' } }, { code: 'ABCD', cmd: { cmd: 'start' } }]);

    fireEvent.click($(container, 'b-dash-manage-WXYZ')!);
    expect($(container, 'dash-control-ABCD')).toBeNull();
    expect(container.querySelectorAll('#dash-god-WXYZ-targets button')).toHaveLength(3);
    fireEvent.click($(container, 'dash-god-WXYZ-target-1')!);
    fireEvent.click($(container, 'dash-god-WXYZ-front')!);
    fireEvent.click($(container, 'dash-god-WXYZ-finish')!);
    await settle();
    expect(server.calls.filter(c => c.url === './api/admin/rooms/command').slice(-2).map(c => c.body)).toEqual([
      { code: 'WXYZ', cmd: { cmd: 'front', target: 1 } }, { code: 'WXYZ', cmd: { cmd: 'finish' } },
    ]);
    expect($(container, 'b-dash-god-WXYZ')!.textContent).toBe('Entrer dans la course');
  });

  it('is absent for a player, and its button never renders', async () => {
    const { container } = await renderServed({ server: true, who: 'player' });
    expect($(container, 'b-dashboard')).toBeNull();
    expect($(container, 's-dashboard')).toBeNull();
    actions.openDashboard();
    expect(getState()).toBe('title');
  });

  it('enters a room as a god from the dashboard: the lobby opens and the server is asked', async () => {
    const { container } = await renderServed({ server: true, who: 'admin' });
    fireEvent.click($(container, 'b-dashboard')!);
    await settle();
    fireEvent.click($(container, 'b-dash-god-ABCD')!);
    expect(getState()).toBe('lobby');
    expect($(container, 's-lobby')!.hidden).toBe(false);
  });
});

/** The Boutique and the Politibox's contract ids (DEC-009), on a game server only. */
const SHOP_IDS = ['b-shop', 's-shop', 'coins', 'shop-tab-box', 'shop-tab-chars', 'shop-tab-parts', 'shop-char-lucie', 'b-buy-char-lucie', 'shop-part-wheels-gold', 'b-buy-part-wheels-gold', 'b-open-box', 'b-open-box-five', 'box-odds', 'shop-error', 'shop-notice', 'b-shop-back', 's-lootbox', 'lb-stage'];

describe('the Boutique and the Politibox (DEC-032..037)', () => {
  beforeEach(() => { box.onPhase = null; box.played = []; box.skips = 0; });

  it('render their contract ids on the game server, and the reveal\'s once a box is open', async () => {
    const { container } = await renderServed({ server: true, who: 'player', coins: 1000 });
    for (const id of SHOP_IDS) expect($(container, id), '#' + id).not.toBeNull();
    fireEvent.click($(container, 'b-shop')!);
    fireEvent.click($(container, 'b-open-box')!);
    await settle();
    act(() => { box.onPhase?.('reveal'); });
    for (const id of ['box-result', 'box-grade', 'b-box-again', 'b-box-five', 'b-box-back', 'box-history']) expect($(container, id), '#' + id).not.toBeNull();
    expect($(container, 'box-count')).toBeNull();                   // one box: no counter
  });

  it('are absent from the static build, title button included', async () => {
    const { container } = await renderServed({ server: false });
    for (const id of SHOP_IDS) expect($(container, id), '#' + id).toBeNull();
    actions.openShop('title');
    expect(getState()).toBe('title');
  });

  it('show a guest the shop with every button disabled and an invitation to sign up', async () => {
    const { container } = await renderServed({ server: true });
    fireEvent.click($(container, 'b-shop')!);
    expect(getState()).toBe('shop');
    expect($(container, 's-shop')!.hidden).toBe(false);
    expect($(container, 'shop-guest')?.textContent).toBe('La Boutique s’ouvre avec un compte : vos courses y rapportent des politicoins.Créer un compte pour tout garder');
    fireEvent.click($(container, 'b-shop-signup')!);               // the button leads to the account screen (D10)
    expect(getState()).toBe('account');
    act(() => { actions.closeAccount(); });
    fireEvent.click($(container, 'b-shop')!);
    expect($(container, 'coins')?.textContent).toBe('0');
    expect(disabled(container, 'b-open-box')).toBe(true);
    expect(disabled(container, 'b-buy-char-lucie')).toBe(true);
    expect(disabled(container, 'b-buy-part-wheels-gold')).toBe(true);
    // every buy button waits; only « Essayer » works, a guest may try on what they cannot buy (DEC-073)
    const buttons = [...container.querySelectorAll<HTMLButtonElement>('#s-shop .shop-card button:not(.shop-try)')];
    expect(buttons.length).toBeGreaterThan(30);
    expect(buttons.every(b => b.disabled)).toBe(true);
    fireEvent.click($(container, 'b-try-part-wheels-gold')!);
    expect(getSnapshot().tryOn).toEqual({ category: 'wheels', value: 'gold' });
    expect($(container, 'b-fit-buy')?.textContent).toBe('Compte requis');
    fireEvent.click($(container, 'b-shop-back')!);
    expect(getState()).toBe('title');
  });

  it('buy a candidate and a part with the token, the bodies naming the item and never a price, then count the coins down', async () => {
    const { container, server } = await renderServed({ server: true, who: 'player', coins: 1000 });
    expect($(container, 'b-shop')?.textContent).toContain('1');
    fireEvent.click($(container, 'b-shop')!);
    expect($(container, 'coins')?.textContent).toBe((1000).toLocaleString('fr-FR'));
    fireEvent.click($(container, 'shop-tab-chars')!);
    expect($(container, 'shop-panel-chars')!.hidden).toBe(false);
    expect($(container, 'b-buy-char-lucie')?.textContent).toBe('Acheter');
    expect($(container, 'b-buy-char-patrick')?.textContent).toBe('Niveau 3 requis');
    expect(disabled(container, 'b-buy-char-patrick')).toBe(true);
    expect($(container, 'b-buy-char-victor')?.textContent).toBe('Acquis');

    fireEvent.click($(container, 'b-buy-char-lucie')!);
    await settle();
    const buy = server.calls.find(c => c.url === './api/shop/char')!;
    expect(buy).toMatchObject({ method: 'POST', auth: 'Bearer tok-player', body: { id: 'lucie' } });
    expect($(container, 'b-buy-char-lucie')?.textContent).toBe('Acquis');
    expect($(container, 'coins')?.textContent).toBe('700');
    expect($(container, 'shop-notice')?.textContent).toBe('Acquis !');

    fireEvent.click($(container, 'shop-tab-parts')!);
    fireEvent.click($(container, 'b-buy-part-wheels-gold')!);
    await settle();
    expect(server.calls.find(c => c.url === './api/shop/part')?.body).toEqual({ category: 'wheels', value: 'gold' });
    expect($(container, 'coins')?.textContent).toBe('300');
    expect($(container, 'b-buy-part-wheels-gold')?.textContent).toBe('Acquis');
    // 300 left: a mythic part (400) is out of reach, a rare one (150) is not.
    expect($(container, 'b-buy-part-underglow-gold')?.textContent).toBe('Pas assez de politicoins');
    expect(disabled(container, 'b-buy-part-wheels-chrome')).toBe(false);
    for (const c of server.calls.filter(c => c.url.startsWith('./api/shop/') || c.url === './api/box/open')) expect(JSON.stringify(c.body)).not.toMatch(/price|cost|amount/);

    // Bought, the candidate is on the roster.
    fireEvent.click($(container, 'b-shop-back')!);
    fireEvent.click($(container, 'b-play')!);
    const lucie = CHARACTERS.findIndex(c => c.id === 'lucie');
    const tile = container.querySelectorAll('#roster .tile')[lucie]!;
    expect(tile.classList.contains('locked')).toBe(false);
  });

  it('show the server\'s refusal on a 402, coins unchanged', async () => {
    const { container } = await renderServed({ server: true, who: 'player', coins: 1000 });
    fireEvent.click($(container, 'b-shop')!);
    // The page thinks it can afford it; the server says otherwise.
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 402, json: async () => ({ error: 'Pas assez de politicoins.' }) })));
    fireEvent.click($(container, 'shop-tab-parts')!);
    fireEvent.click($(container, 'b-buy-part-wheels-gold')!);
    await settle();
    expect($(container, 'shop-error')?.textContent).toBe('Pas assez de politicoins.');
    expect($(container, 'shop-error')!.hidden).toBe(false);
    expect($(container, 'coins')?.textContent).toBe((1000).toLocaleString('fr-FR'));
    expect(getState()).toBe('shop');
  });

  it('open a Politibox: charge it, play the opening, skip on a tap, show the prize, and go back', async () => {
    const drop = { kind: 'part', id: 'wheels:gold', grade: 'mythic', duplicate: true, refund: 400 };
    const { container, server } = await renderServed({ server: true, who: 'player', coins: 150, drop });
    fireEvent.click($(container, 'b-shop')!);
    expect(disabled(container, 'b-open-box')).toBe(false);
    fireEvent.click($(container, 'b-open-box')!);
    await settle();
    expect(server.calls.find(c => c.url === './api/box/open')).toMatchObject({ method: 'POST', body: {}, auth: 'Bearer tok-player' });
    expect(getState()).toBe('lootbox');
    expect(box.played).toEqual([[drop]]);
    expect($(container, 's-lootbox')!.hidden).toBe(false);
    expect($(container, 'box-result')).toBeNull();                 // still opening
    expect(container.querySelector('.lb-hint')?.textContent).toBe('Touchez pour passer');
    fireEvent.click($(container, 'lb-stage')!);
    expect(box.skips).toBe(1);
    act(() => { box.onPhase?.('tease'); });
    expect(container.querySelector('.kr-tease')).not.toBeNull();
    expect(container.querySelector('.kr-reveal')?.className).toContain('kr-reveal-mythic');
    expect(container.querySelector('.lb-hint')).not.toBeNull();   // a tap still hurries the tease along
    act(() => { box.onPhase?.('burst'); });
    expect(container.querySelector('.kr-flash')).not.toBeNull();
    expect(container.querySelector('.lb-hint')).toBeNull();
    act(() => { box.onPhase?.('reveal'); });
    expect($(container, 'box-result')?.textContent).toBe('Pièce : Roues doréesDoublon : +400 politicoins remboursés');
    expect($(container, 'box-refund')?.textContent).toBe('Doublon : +400 politicoins remboursés');
    expect($(container, 'box-grade')?.getAttribute('data-grade')).toBe('mythic');
    expect($(container, 'box-grade')?.textContent).toBe('Mythique');
    expect(container.querySelector('#s-lootbox .reveal-card')?.getAttribute('data-kind')).toBe('part');
    // 150 - 120 + 400 refunded: enough for another, not for five
    expect(getSnapshot().account!.profile.coins).toBe(430);
    expect(disabled(container, 'b-box-again')).toBe(false);
    expect(disabled(container, 'b-box-five')).toBe(true);
    expect($(container, 'b-box-five')?.textContent).toBe('Ouvrir ×5 · 550');
    fireEvent.click($(container, 'b-box-back')!);
    expect(getState()).toBe('shop');
    expect($(container, 'coins')?.textContent).toBe('430');
  });

  it('open five at once: one call with count 5, the counter and one card per reveal, the history under the card', async () => {
    const drops = [
      { kind: 'coins', amount: 5 }, { kind: 'char', id: 'lucie', grade: 'common', duplicate: false, refund: 0 },
      { kind: 'trail', id: 'laser', grade: 'incredible', duplicate: false, refund: 0 }, { kind: 'coins', amount: 500 }, { kind: 'coins', amount: 10 },
    ];
    const recent = [{ kind: 'coins', amount: 10, at: 5 }, { kind: 'part', id: 'wheels:gold', grade: 'mythic', at: 4 }, { kind: 'trail', id: 'laser', grade: 'incredible', at: 3 }];
    const { container, server } = await renderServed({ server: true, who: 'player', coins: 600, drops, stats: { recent } });
    fireEvent.click($(container, 'b-shop')!);
    // the shop: the odds as the library's table, the bundle button at its price, the history
    expect(container.querySelector('#box-odds')?.className).toBe('odds-table');
    expect(container.querySelector('#box-odds caption')?.textContent).toContain('cinq pour 550');
    expect([...container.querySelectorAll('#box-odds tbody tr')].map(r => r.textContent)).toEqual(['Candidat·e2 %', 'Pièce ou traînée4 %', 'Politicoins94 %', '30 politicoins40 %', '40 politicoins30 %', '60 politicoins16 %', '120 politicoins6 %', '500 politicoins2 %']);
    expect($(container, 'b-open-box-five')?.textContent).toBe('Ouvrir ×5 · 550');
    expect(disabled(container, 'b-open-box-five')).toBe(false);
    expect([...container.querySelectorAll('#shop-history .drop-chip')].map(c => c.textContent + '|' + c.getAttribute('data-grade'))).toEqual(['10 politicoins|common', 'Roues dorées|mythic', 'Laser|incredible']);

    fireEvent.click($(container, 'b-open-box-five')!);
    await settle();
    expect(server.calls.find(c => c.url === './api/box/open')).toMatchObject({ method: 'POST', body: { count: 5 }, auth: 'Bearer tok-player' });
    expect(getState()).toBe('lootbox');
    expect(box.played).toEqual([drops]);
    expect($(container, 'box-count')?.textContent).toBe('1 / 5');
    act(() => { box.onPhase?.('reveal', 0); });
    expect($(container, 'box-result')?.textContent).toBe('5 politicoins');
    act(() => { box.onPhase?.('next', 0); });
    expect(container.querySelector('.kr-reveal-card')?.className).toBe('kr-reveal-card kr-sink');
    act(() => { box.onPhase?.('drop', 1); });
    expect($(container, 'box-result')).toBeNull();
    expect($(container, 'box-count')?.textContent).toBe('2 / 5');
    act(() => { box.onPhase?.('reveal', 2); });
    expect($(container, 'box-count')?.textContent).toBe('3 / 5');
    expect($(container, 'box-result')?.textContent).toBe('Traînée : Laser');
    expect($(container, 'box-grade')?.getAttribute('data-grade')).toBe('incredible');
    act(() => { box.onPhase?.('hold', 4); });
    expect($(container, 'box-result')?.textContent).toBe('10 politicoins');
    expect([...container.querySelectorAll('#box-history .drop-chip')].map(c => c.textContent)).toEqual(['10 politicoins', 'Roues dorées', 'Laser']);
    // 600 - 550 + 515 (the shop's counter stays mounted under the stage)
    expect($(container, 'coins')?.textContent).toBe('565');
    expect(getSnapshot().account!.profile.coins).toBe(565);
    expect(disabled(container, 'b-box-five')).toBe(false);
    fireEvent.click($(container, 'b-box-back')!);
    expect(getState()).toBe('shop');
    expect(getSnapshot().shop.drops).toEqual([]);
  });

  it('offer an account its first Politibox, show the guarantee’s countdown, and sell the trails at their price (D11)', async () => {
    const { container, server } = await renderServed({ server: true, who: 'player', coins: 1600, stats: { boxes: 0, pity: 9 } });
    fireEvent.click($(container, 'b-shop')!);
    expect($(container, 'b-open-box')?.textContent).toBe('Ouvrir votre première Politibox · offerte');
    expect(disabled(container, 'b-open-box')).toBe(false);
    expect($(container, 'box-pity')?.textContent).toBe('Garantie : une pièce ou une traînée que vous n’avez pas dans 3 urnes au plus.');
    expect(container.querySelector('#box-odds caption')?.textContent).toContain('Aucune urne ne rend moins de 30 politicoins');
    fireEvent.click($(container, 'shop-tab-parts')!);
    expect($(container, 'shop-trail-ribbon')?.textContent?.replace(/\s/g, ' ')).toContain('1 500');
    expect(disabled(container, 'b-trail-ribbon')).toBe(false);          // 1,600 politicoins buy a rare trail
    expect(disabled(container, 'b-trail-laser')).toBe(true);            // not the laser, at 4,000
    fireEvent.click($(container, 'b-trail-ribbon')!);
    await settle();
    expect(server.calls.find(c => c.url === './api/shop/part')?.body).toEqual({ category: 'trail', value: 'ribbon' });
  });

  it('say when the next Politibox is the guaranteed one', async () => {
    const { container } = await renderServed({ server: true, who: 'player', coins: 500, stats: { boxes: 30, pity: 11 } });
    fireEvent.click($(container, 'b-shop')!);
    expect($(container, 'box-pity')?.textContent).toBe('Garantie : votre prochaine urne contient une pièce ou une traînée que vous n’avez pas.');
    expect($(container, 'b-open-box')?.textContent).toBe('Ouvrir une Politibox · 120');
  });

  it('keep "Encore une !" disabled under the price of a box', async () => {
    const { container } = await renderServed({ server: true, who: 'player', coins: 125, drop: { kind: 'coins', amount: 5 } });
    fireEvent.click($(container, 'b-shop')!);
    fireEvent.click($(container, 'b-open-box')!);
    await settle();
    act(() => { box.onPhase?.('reveal'); });
    expect($(container, 'box-result')?.textContent).toBe('5 politicoins');
    expect(disabled(container, 'b-box-again')).toBe(true);
    fireEvent.click($(container, 'b-box-back')!);
    expect(disabled(container, 'b-open-box')).toBe(true);
  });

  it('open on the candidates from a locked roster tile, and come back to the roster', async () => {
    const { container } = await renderServed({ server: true, who: 'player', coins: 0 });
    fireEvent.click($(container, 'b-play')!);
    const lucie = CHARACTERS.findIndex(c => c.id === 'lucie');
    const tile = container.querySelectorAll('#roster .tile')[lucie] as HTMLButtonElement;
    expect(tile.disabled).toBe(false);
    expect(tile.getAttribute('data-lock')).toContain('Boutique');
    fireEvent.click(tile);
    expect(getState()).toBe('shop');
    expect($(container, 'shop-panel-chars')!.hidden).toBe(false);
    expect(getSnapshot().charIdx).not.toBe(lucie);
    fireEvent.click($(container, 'b-shop-back')!);
    expect(getState()).toBe('select');
  });

  it('keep a locked tile inert on the static build', () => {
    const { container } = render(<App />);
    fireEvent.click($(container, 'b-play')!);
    const lucie = CHARACTERS.findIndex(c => c.id === 'lucie');
    const tile = container.querySelectorAll('#roster .tile')[lucie] as HTMLButtonElement;
    expect(tile.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(tile);
    expect(getState()).toBe('select');
  });
});

describe('the fitting room and the Garage everywhere (DEC-072, DEC-073)', () => {
  it('try a part on the podium, buy it from the fitting room, then equip it into the Garage and come back', async () => {
    resetGarage();
    const { container } = await renderServed({ server: true, who: 'player', coins: 1000 });
    fireEvent.click($(container, 'b-shop')!);
    fireEvent.click($(container, 'shop-tab-parts')!);
    fireEvent.click($(container, 'b-try-part-wheels-gold')!);
    expect(getSnapshot().tryOn).toEqual({ category: 'wheels', value: 'gold' });
    expect(myStyle(CHARACTERS[G.charIdx]!).wheels).toBe('gold');              // worn on the podium, not owned
    expect(localStorage.getItem('politikart-kart')).toBeNull();               // and nothing stored
    expect($(container, 'shop-part-wheels-gold')!.className).toContain('trying');
    expect($(container, 'shop-fitting-name')?.textContent).toBe('Roues dorées');
    expect($(container, 'b-fit-buy')?.textContent).toBe('Acheter · 400');
    fireEvent.click($(container, 'b-fit-buy')!);
    await settle();
    expect($(container, 'b-buy-part-wheels-gold')?.textContent).toBe('Acquis');
    fireEvent.click($(container, 'b-fit-equip')!);
    expect(getState()).toBe('garage');
    expect(getSnapshot().tryOn).toBeNull();
    expect(JSON.parse(localStorage.getItem('politikart-kart')!)).toEqual({ wheels: 'gold' });
    expect(pressed(container, 'g-wheels-gold')).toBe('true');
    expect($(container, 'b-garage-back')?.textContent).toBe('Retour à la boutique');
    fireEvent.click($(container, 'b-garage-back')!);
    expect(getState()).toBe('shop');
    fireEvent.click($(container, 'b-shop-back')!);
    expect(getState()).toBe('title');
    resetGarage();
  });

  it('take the tried part off when the shop is left, so a race never wears it', async () => {
    resetGarage();
    const { container } = await renderServed({ server: true, who: 'player', coins: 0 });
    fireEvent.click($(container, 'b-shop')!);
    fireEvent.click($(container, 'shop-tab-parts')!);
    fireEvent.click($(container, 'b-try-trail-laser')!);
    expect(myStyle(CHARACTERS[G.charIdx]!).trail).toBe('laser');
    expect($(container, 'b-fit-box')).toBeNull();
    expect($(container, 'b-fit-buy')?.textContent?.replace(/\s/g, ' ')).toBe('Encore 4 000 politicoins');   // trails are sold (D11): the laser costs 4,000
    fireEvent.click($(container, 'b-try-trail-laser')!);                          // the same again takes it off
    expect(getSnapshot().tryOn).toBeNull();
    fireEvent.click($(container, 'b-try-part-exhaust-turbine')!);
    expect($(container, 'b-fit-buy')?.textContent).toContain('Encore');
    fireEvent.click($(container, 'b-shop-back')!);
    expect(getSnapshot().tryOn).toBeNull();
    expect(myStyle(CHARACTERS[G.charIdx]!).exhaust).not.toBe('turbine');
  });

  it('show what the balance buys in the shop window, or the next goal and how far it is', async () => {
    const rich = await renderServed({ server: true, who: 'player', coins: 450 });
    fireEvent.click($(rich.container, 'b-shop')!);
    const picks = [...rich.container.querySelectorAll('#shop-picks .shop-card')];
    expect(picks.length).toBe(4);
    expect(picks.every(c => c.querySelector('.shop-spotlight')?.textContent === 'À votre portée')).toBe(true);
    expect($(rich.container, 'shop-collection')?.getAttribute('role')).toBe('meter');
    cleanup();
    if (getSnapshot().account) actions.logOut();
    while (getState() !== 'title') transition('title');
    const poor = await renderServed({ server: true, who: 'player', coins: 40 });
    fireEvent.click($(poor.container, 'b-shop')!);
    expect($(poor.container, 'shop-picks')).toBeNull();
    expect($(poor.container, 'shop-next-meter')?.textContent).toContain('encore 110 politicoins');
  });

  it('equip a part won in the Politibox straight from its reveal', async () => {
    resetGarage();
    const drop = { kind: 'part', id: 'exhaust:turbine', grade: 'incredible', duplicate: false, refund: 0 };
    const { container } = await renderServed({ server: true, who: 'player', coins: 150, drop });
    fireEvent.click($(container, 'b-shop')!);
    fireEvent.click($(container, 'b-open-box')!);
    await settle();
    act(() => { box.onPhase?.('reveal'); });
    fireEvent.click($(container, 'b-box-equip')!);
    expect(getState()).toBe('garage');
    expect(JSON.parse(localStorage.getItem('politikart-kart')!)).toEqual({ exhaust: 'turbine' });
    resetGarage();
  });

  it('count on the title\'s Garage card the parts won since the last visit, and clear them once it is opened', async () => {
    localStorage.removeItem('politikart-garage-seen');
    const { container } = await renderServed({ server: true, who: 'player', owned: { chars: [], parts: ['wheels:gold', 'spoiler:wing'], trails: ['laser'] } });
    act(() => { actions.hideNote(); });
    const card = $(container, 'b-garage-title')!;
    expect(card.querySelector('.mc-badge')?.textContent).toBe('+3');
    expect(card.querySelector('.mc-sub')?.textContent).toBe('Pièces à monter !');
    fireEvent.click(card);
    expect(getState()).toBe('garage');
    expect(localStorage.getItem('politikart-garage-seen')).toBe('3');
    fireEvent.click($(container, 'b-garage-back')!);
    expect($(container, 'b-garage-title')!.querySelector('.mc-badge')).toBeNull();
  });
});

describe('the Garage locks (DEC-035)', () => {
  const chipsOf = (container: HTMLElement) => [...container.querySelectorAll<HTMLButtonElement>('#s-garage .chip')];

  it('offer every option, badge-free, on the static build', async () => {
    const { container } = await renderServed({ server: false });
    fireEvent.click($(container, 'b-play')!);
    fireEvent.click($(container, 'b-garage')!);
    const chips = chipsOf(container);
    expect(chips.length).toBeGreaterThan(40);
    expect(chips.filter(c => c.getAttribute('aria-disabled'))).toEqual([]);
    expect(container.querySelectorAll('#s-garage .chip-badge')).toHaveLength(0);
    fireEvent.click($(container, 'g-trail-laser')!);
    fireEvent.click($(container, 'g-skin-flames')!);
    expect(pressed(container, 'g-trail-laser')).toBe('true');
    expect(JSON.parse(localStorage.getItem('politikart-kart')!)).toEqual({ trail: 'laser', skin: 'flames' });
    expect($(container, 'g-trail-note')?.textContent).toBe('Les traînées se gagnent dans la Politibox.');
    resetGarage();
  });

  it('lock what the account does not own behind its grade, whose tap opens the Boutique on the parts (a trail: on the Politibox)', async () => {
    resetGarage();
    const { container } = await renderServed({ server: true, who: 'player', owned: { chars: [], parts: ['wheels:chrome'], trails: [] } });
    fireEvent.click($(container, 'b-play')!);
    fireEvent.click($(container, 'b-garage')!);
    // Commons and what is owned are open; the rest is greyed with its grade.
    for (const id of ['g-wheels-classic', 'g-wheels-chrome', 'g-spoiler-standard', 'g-exhaust-stock', 'g-trail-none', 'g-pods-off']) expect($(container, id)?.getAttribute('aria-disabled'), id).toBeNull();
    expect($(container, 'g-wheels-gold')?.getAttribute('aria-disabled')).toBe('true');
    expect($(container, 'g-exhaust-turbine')?.getAttribute('aria-disabled')).toBe('true');
    expect($(container, 'g-buy-wheels-chrome')).toBeNull();
    const badge = container.querySelector('#g-buy-wheels-gold [data-grade]')!;
    expect(badge.getAttribute('data-grade')).toBe('mythic');
    expect(badge.textContent).toBe('Mythique');
    expect(container.querySelector('#g-buy-exhaust-turbine [data-grade]')?.getAttribute('data-grade')).toBe('incredible');
    expect(container.querySelector('#g-buy-trail-laser [data-grade]')?.getAttribute('data-grade')).toBe('incredible');

    // A tap on the locked chip itself changes nothing.
    fireEvent.click($(container, 'g-wheels-gold')!);
    expect(pressed(container, 'g-wheels-classic')).toBe('true');
    expect(localStorage.getItem('politikart-kart')).toBeNull();
    // An owned rare option is picked like any common.
    fireEvent.click($(container, 'g-wheels-chrome')!);
    expect(pressed(container, 'g-wheels-chrome')).toBe('true');
    expect(JSON.parse(localStorage.getItem('politikart-kart')!)).toEqual({ wheels: 'chrome' });

    // The badge leads to the Boutique's parts, and "Retour" back to the Garage (DEC-072), then the roster.
    fireEvent.click($(container, 'g-buy-wheels-gold')!);
    expect(getState()).toBe('shop');
    expect(getSnapshot().shop.tab).toBe('parts');
    expect($(container, 'shop-panel-parts')!.hidden).toBe(false);
    expect(JSON.parse(localStorage.getItem('politikart-kart')!)).toEqual({ wheels: 'chrome' });
    fireEvent.click($(container, 'b-shop-back')!);
    expect(getState()).toBe('garage');
    fireEvent.click($(container, 'b-garage-back')!);
    expect(getState()).toBe('select');

    fireEvent.click($(container, 'b-garage')!);
    fireEvent.click($(container, 'g-buy-trail-laser')!);
    expect(getState()).toBe('shop');
    expect(getSnapshot().shop.tab).toBe('box');
    resetGarage();
  });

  it('show a stale edit the account does not own as the candidate default, and an owned one as picked', async () => {
    localStorage.setItem('politikart-kart', JSON.stringify({ wheels: 'gold', skin: 'flames' }));
    loadGarage();
    const { container } = await renderServed({ server: true, who: 'player', owned: { chars: [], parts: ['wheels:gold'], trails: [] } });
    fireEvent.click($(container, 'b-play')!);
    fireEvent.click($(container, 'b-garage')!);
    expect($(container, 'g-wheels-gold')?.getAttribute('aria-disabled')).toBeNull();
    expect(pressed(container, 'g-wheels-gold')).toBe('true');
    expect(pressed(container, 'g-skin-flames')).toBe('false');
    expect(pressed(container, 'g-skin-flat')).toBe('true');
    expect(JSON.parse(localStorage.getItem('politikart-kart')!)).toEqual({ wheels: 'gold', skin: 'flames' });   // the edit is kept, just not worn
    resetGarage();
  });

  it('lock everything beyond the commons for a guest on the server', async () => {
    const { container } = await renderServed({ server: true });
    fireEvent.click($(container, 'b-play')!);
    fireEvent.click($(container, 'b-garage')!);
    expect($(container, 'g-wheels-gold')?.getAttribute('aria-disabled')).toBe('true');
    expect($(container, 'g-sticker-tricolore')?.getAttribute('aria-disabled')).toBeNull();
    expect(chipsOf(container).filter(c => c.getAttribute('aria-disabled')).length).toBeGreaterThan(25);
  });
});

describe('Compte stats (stage 6c)', () => {
  const STATS = { races: 3, wins: 1, podiums: 2, dnf: 1, finished: 2, solo: 3, boxes: 4, coinsEarned: 260, coinsSpent: 480, bestLap: { elysee: 61.2 }, bestTime: { elysee: 190.5 } };

  it('change the password from the account screen: refused on a wrong current one, then done on a new session', async () => {
    const { container } = await renderServed({ server: true, who: 'player' });
    fireEvent.click($(container, 'b-account')!);
    const type = (id: string, value: string) => fireEvent.change($(container, id)!, { target: { value } });
    expect(disabled(container, 'b-acc-password')).toBe(true);
    type('acc-pass-current', 'not-it'); type('acc-pass-next', 'nouveau-secret');
    await act(async () => { fireEvent.click($(container, 'b-acc-password')!); });
    await settle();
    expect($(container, 'acc-pass-status')?.textContent).toMatch(/actuel incorrect/);
    type('acc-pass-current', 'secret1');
    await act(async () => { fireEvent.click($(container, 'b-acc-password')!); });
    await settle();
    expect($(container, 'acc-pass-status')?.textContent).toMatch(/Mot de passe changé/);
    expect(getSnapshot().account?.token).toBe('tok-new');
    expect(($(container, 'acc-pass-current') as HTMLInputElement).value).toBe('');
  });

  it('show the account its politicoins, its figures, its collection and its best laps per circuit', async () => {
    const { container } = await renderServed({ server: true, who: 'player', coins: 250, stats: STATS, owned: { chars: ['lucie'], parts: ['wheels:gold'], trails: ['laser'] } });
    fireEvent.click($(container, 'b-account')!);
    expect($(container, 'acc-coins')?.textContent).toBe('250');
    expect($(container, 'acc-stats')).not.toBeNull();
    expect($(container, 'acc-fig-races')?.textContent).toContain('3');
    expect($(container, 'acc-fig-wins')?.textContent).toContain('1');
    expect($(container, 'acc-fig-podiums')?.textContent).toContain('2');
    expect($(container, 'acc-fig-dnf')?.textContent).toContain('1');
    expect($(container, 'acc-fig-boxes')?.textContent).toContain('4');
    expect($(container, 'acc-fig-coins')?.textContent).toContain('260');
    expect($(container, 'acc-fig-coins')?.textContent).toContain('480');
    expect($(container, 'acc-fig-collection')?.textContent).toMatch(/^\d+ %collection · 3 \/ \d+ /);
    const rows = [...container.querySelectorAll('#acc-bestlaps tr')];
    expect(rows).toHaveLength(TRACKS.length);
    expect(rows[0]!.textContent).toContain('1:01.20');
    expect(rows[0]!.textContent).toContain('3:10.50');
    expect(rows[1]!.textContent).toContain('—');
    expect($(container, 'acc-friend-stats')).toBeNull();
  });

  it('show a friend\'s figures on "Stats", from the server, and close them', async () => {
    setTransport(OpenSocket);
    const { container, server } = await renderServed({ server: true, who: 'player' });
    act(() => { OpenSocket.last!.open(); });
    act(() => { OpenSocket.last!.serve({ t: 'friends', list: [{ id: 'u-z', name: 'Zoé', level: 4, status: 'friend', online: true, room: null }, { id: 'u-y', name: 'Yann', level: 2, status: 'incoming', online: false, room: null }] }); });
    fireEvent.click($(container, 'b-account')!);
    expect($(container, 'b-friend-stats-u-z')).not.toBeNull();
    expect($(container, 'b-friend-stats-u-y')).toBeNull();                       // a request is not a friend yet
    fireEvent.click($(container, 'b-friend-stats-u-z')!);
    await settle();
    expect(server.calls.find(c => c.url === './api/stats/friends')).toMatchObject({ method: 'GET', auth: 'Bearer tok-player' });
    const panel = $(container, 'acc-friend-stats')!;
    expect(panel.textContent).toContain('Zoé · niveau 4');
    expect(panel.textContent).toContain('9');
    expect(panel.textContent).toContain('6 %');
    expect(panel.textContent).toContain('3 / 50');
    expect(container.querySelector('#acc-friend-bestlaps tr')?.textContent).toContain('0:58.50');
    fireEvent.click($(container, 'b-friend-stats-close')!);
    expect($(container, 'acc-friend-stats')).toBeNull();
  });

  it('show a guest none of it', async () => {
    const { container } = await renderServed({ server: true });
    fireEvent.click($(container, 'b-account')!);
    for (const id of ['acc-stats', 'acc-coins', 'acc-bestlaps', 'acc-friend-stats']) expect($(container, id), '#' + id).toBeNull();
    await actions.showFriendStats('u-z');
    expect(getSnapshot().friendStats).toBeNull();
  });
});

describe('one account in full on the dashboard', () => {
  it('opens on a click on the pseudo, lists what the account owns, and offers a candidate it lacks', async () => {
    const { container, server } = await renderServed({ server: true, who: 'admin' });
    fireEvent.click($(container, 'b-dashboard')!);
    await settle();
    const id = (getSnapshot().dashboard.users[0]!).id;
    fireEvent.click($(container, 'b-dash-open-' + id)!);
    await settle();
    expect($(container, 'dash-user')).not.toBeNull();
    expect($(container, 'dash-user-chars')!.textContent).toContain('Nathalie Artichaut');
    expect($(container, 'dash-user-races')!.textContent).toContain('9');
    fireEvent.change($(container, 'dash-give-item')!, { target: { value: 'lulu' } });
    fireEvent.click($(container, 'b-dash-give')!);
    await settle();
    expect(server.calls.find(c => c.url === './api/admin/grant')).toMatchObject({ method: 'POST', body: { id, kind: 'char', item: 'lulu' }, auth: 'Bearer tok-admin' });
    fireEvent.click($(container, 'b-dash-take-char-lucie')!);
    await settle();
    expect(server.calls.find(c => c.url === './api/admin/revoke')).toMatchObject({ body: { id, kind: 'char', item: 'lucie' } });
    fireEvent.click($(container, 'b-dash-user-close')!);
    expect($(container, 'dash-user')).toBeNull();
  });
});

describe('the dashboard grant (stage 6c)', () => {
  it('credits the typed amount to an account with the token, and says so', async () => {
    const { container, server } = await renderServed({ server: true, who: 'admin' });
    fireEvent.click($(container, 'b-dashboard')!);
    await settle();
    expect($(container, 'dash-users')!.textContent).toContain((1250).toLocaleString('fr-FR') + ' politicoins');
    fireEvent.change($(container, 'dash-grant-amount')!, { target: { value: '250' } });
    fireEvent.click($(container, 'b-grant-u-z')!);
    await settle();
    expect(server.calls.find(c => c.url === './api/admin/coins')).toMatchObject({ method: 'POST', body: { id: 'u-z', amount: 250 }, auth: 'Bearer tok-admin' });
    expect($(container, 'dash-status')?.textContent).toBe('250 politicoins crédités à Zoé (solde ' + (1500).toLocaleString('fr-FR') + ').');

    fireEvent.change($(container, 'dash-grant-amount')!, { target: { value: '1.5' } });
    fireEvent.click($(container, 'b-grant-u-z')!);
    await settle();
    expect(server.calls.filter(c => c.url === './api/admin/coins')).toHaveLength(1);
    expect($(container, 'dash-status')?.textContent).toBe('Un nombre entier de politicoins (négatif pour en reprendre).');
  });
});

describe('ownedOf (DEC-035)', () => {
  it('is null without a server, the commons for a guest on one, and the account\'s inventory signed in', async () => {
    expect(ownedOf({ netAvailable: false, account: null })).toBeNull();
    expect(ownedOf({ netAvailable: true, account: null })).toEqual({ chars: [], parts: [], trails: [] });
    const profile = profileOf('player', { owned: { chars: ['lucie'], parts: ['wheels:gold'], trails: [] } });
    expect(ownedOf({ netAvailable: true, account: { token: 't', profile } })).toEqual(profile.owned);
  });

  it('is what the Garage draws with: a guest on a server sees an unowned edit dropped, the static build does not', async () => {
    localStorage.setItem('politikart-kart', JSON.stringify({ wheels: 'gold' }));
    loadGarage();
    await renderServed({ server: true });
    expect(myStyle(CHARACTERS[0]!).wheels).toBe('classic');
    cleanup();
    await renderServed({ server: false });
    expect(myStyle(CHARACTERS[0]!).wheels).toBe('gold');
    resetGarage();
  });
});

/**
 * A solo race on screen without the engine: the store's race flag is set by
 * "C'est parti" (startRace itself is stubbed), then the local kart is put in
 * G as startField would and the machine walked into the countdown, which is
 * when the store captures the kart for the card.
 */
function raceWith(style: Record<string, unknown>) {
  const def = CHARACTERS[0]!;
  const player = { def, style: { ...builtinStyle(def), ...style }, rank: 0, finished: true, finishTime: 100.5, bestLap: 31.2, powerUses: 2, isAI: false };
  act(() => { actions.play(); actions.toTracks(); actions.start(); });
  engine.player = player; engine.karts = [player];
  act(() => { transition('countdown'); });
  return player;
}
describe('"C\'est parti" in the browser', () => {
  it('shows the race\'s placeholder first, then starts the race, when the circuit is not built ahead', async () => {
    const { container } = render(<App />);
    const raf = vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(cb => { setTimeout(() => cb(0), 0); return 0; });
    const started = vi.mocked(startRace); started.mockClear();
    STREAM.on = true;
    try {
      act(() => { actions.play(); actions.toTracks(); actions.start(); });
      expect(started).not.toHaveBeenCalled();                              // the placeholder is painted before the build holds the page
      expect(container.querySelector('#race-loading[aria-busy="true"]')).not.toBeNull();
      expect(container.querySelectorAll('#race-loading .skeleton')).toHaveLength(4);
      await act(async () => { await new Promise(r => setTimeout(r, 20)); });
      expect(started).toHaveBeenCalledTimes(1);
      expect(container.querySelector('#race-loading')).toBeNull();
    } finally { STREAM.on = false; raf.mockRestore(); }
  });
});

/** The engine's state, typed loosely: state.js starts it with no kart at all, which TypeScript reads as `null` for good. */
const engine = G as unknown as { player: unknown; karts: unknown[] };
const leaveRace = () => { engine.player = null; engine.karts = []; };

describe('the kart card and the coin line (stage 7)', () => {
  afterEach(leaveRace);

  it('shows the kart on the pause screen: the candidate with their grade, the parts fitted and the trail', async () => {
    const { container } = await renderServed({ server: false });
    expect($(container, 'pause-kart')).toBeNull();                 // no race yet
    raceWith({ wheels: 'gold', spoiler: 'wing', sticker: 'tricolore', trail: 'confetti' });
    act(() => { transition('paused'); });
    const card = $(container, 'pause-kart')!;
    expect(card).not.toBeNull();
    expect(card.closest('#s-pause')).not.toBeNull();
    expect(card.querySelector('.name')?.textContent).toBe(CHARACTERS[0]!.name);
    expect(card.querySelector('.kart-title')?.textContent).toBe(CHARACTERS[0]!.title);
    expect(card.querySelector('.kart-head .grade')?.getAttribute('data-grade')).toBe('common');
    expect(card.querySelector('.kart-head .grade')?.textContent).toBe('Commun');
    // the built-in look (classic wheels, standard spoiler, flat skin...) is not listed; the rest is, in catalogue order with its grade
    const parts = [...card.querySelectorAll('.kart-part')].map(p => [p.querySelector('.kart-part-label')?.textContent, p.querySelector('.kart-part-value')?.textContent, p.getAttribute('data-grade')]);
    expect(parts).toEqual([['Roues', 'Dorées', 'mythic'], ['Aileron', 'Grand aileron', 'rare'], ['Autocollant', 'Tricolore', 'common']]);
    expect(card.querySelector('.kart-trail')?.textContent).toBe('Confettis');
    expect(card.querySelector('.kart-trail')?.getAttribute('data-grade')).toBe('mythic');
    act(() => { transition('race'); transition('paused'); });     // resuming and pausing again keeps the same kart
    expect($(container, 'pause-kart')!.querySelectorAll('.kart-part')).toHaveLength(3);
  });

  it('names the layout on the pause screen, and shows no connection in solo play (stage 8)', async () => {
    const { container } = await renderServed({ server: false });
    (G as unknown as { layout: unknown }).layout = { name: 'Jour de manif' };
    raceWith({});
    act(() => { transition('paused'); });
    expect($(container, 'pause-layout')?.textContent).toBe('Tracé du jour : « Jour de manif »');
    expect(($(container, 'pause-net') as HTMLElement).hidden).toBe(true);
    (G as unknown as { layout: unknown }).layout = null;
  });

  it('puts the top three on the podium with their portraits (stage 8)', async () => {
    const { container } = await renderServed({ server: false });
    raceWith({});
    act(() => { transition('race'); transition('results'); });
    const places = [...$(container, 'r-podium')!.querySelectorAll('.podium-place')];
    expect(places).toHaveLength(1);
    expect(places[0]!.querySelector('.pd-name')?.textContent).toBe(CHARACTERS[0]!.name);
    expect(places[0]!.querySelector('.pd-step')?.textContent).toBe('1er');
    expect(places[0]!.querySelector('.pd-value')?.textContent).toBe('1:40.50');
    expect(places[0]!.classList.contains('you')).toBe(true);
  });

  it('shows a stock kart with no part and no trail line, and the card again on the results with the table intact', async () => {
    const { container } = await renderServed({ server: false });
    raceWith({});
    act(() => { transition('race'); transition('results'); });
    const card = $(container, 'r-kart')!;
    expect(card.closest('#s-results')).not.toBeNull();
    expect(card.querySelectorAll('.kart-part')).toHaveLength(0);
    expect(card.querySelector('.kart-trail')).toBeNull();
    expect($(container, 'r-body')!.querySelectorAll('tr')).toHaveLength(1);
    expect($(container, 'r-xp')).toBeNull();                       // the static build has no accounts: no XP line at all
  });

  it('adds the politicoins and the daily bonus to the XP line of an account', async () => {
    const { container, server } = await renderServed({ server: true, who: 'player', progress: { gained: 40, coins: 60, bonus: { daily: true, levelUp: false, levelUpCoins: 0 } } });
    raceWith({ trail: 'laser' });
    act(() => { transition('race'); transition('results'); });
    await settle();
    expect(server.calls.find(c => c.url === './api/progress')).toMatchObject({ method: 'POST', auth: 'Bearer tok-player', body: { rank: 0, field: 1, finished: true, charId: 'victor' } });
    // the gains as a breakdown that counts up (GainBreakdown): one line per amount, the figure kept in the DOM
    const lines = (el: Element | null) => [...(el?.querySelectorAll('.gain-line') ?? [])].map(l => l.textContent);
    expect(lines($(container, 'r-xp'))).toEqual(['+40 XP', '+60 politicoins', '+50 bonus du jour']);
    expect($(container, 'r-xp')?.querySelector('.gain-notes')).toBeNull();
    expect(($(container, 'r-xp')?.querySelector('.gain-value') as HTMLElement).style.getPropertyValue('--to')).toBe('40');
    expect($(container, 'r-kart')!.querySelector('.kart-trail')?.textContent).toBe('Laser');
    expect(getSnapshot().account!.profile.coins).toBe(60);
  });

  it('shows the run: the goals as stamps, and what the coins picked, the goals and the streak paid', async () => {
    const bonus = { daily: false, levelUp: false, levelUpCoins: 0, pickups: 7, goals: 2, goalXp: 30, goalCoins: 50, streak: 3, streakCoins: 18 };
    const { container, server } = await renderServed({ server: true, who: 'player', progress: { gained: 100, coins: 135, bonus } });
    const player = raceWith({}) as Record<string, unknown>;
    player.pickups = 7; player.tally = { turbos: 2 };
    (G as unknown as { goals: unknown }).goals = pickGoals(1);
    act(() => { transition('race'); transition('results'); });
    await settle();
    expect(server.calls.find(c => c.url === './api/progress')?.body).toMatchObject({ pickups: 7 });
    expect($(container, 'r-run')?.querySelectorAll('.rs-goal')).toHaveLength(3);
    expect($(container, 'r-run')?.querySelector('.streak')?.textContent).toContain('3 podiums');
    expect([...$(container, 'r-xp')!.querySelectorAll('.gain-line')].map(l => l.textContent)).toEqual([
      '+100 XP (dont 30 d’objectifs)', '+135 politicoins', '+7 politicoins ramassés', '+50 politicoins (2 objectifs)', '+18 série de 3 podiums',
    ]);
  });

  it('names the level reached and its politicoins', async () => {
    const { container } = await renderServed({ server: true, who: 'player', progress: { gained: 90, coins: 45, bonus: { daily: false, levelUp: true, levelUpCoins: 200 }, level: 2 } });
    raceWith({});
    act(() => { transition('race'); transition('results'); });
    await settle();
    expect([...$(container, 'r-xp')!.querySelectorAll('.gain-line')].map(l => l.textContent)).toEqual(['+90 XP', '+45 politicoins', '+200 politicoins (niveau 2)']);
    expect($(container, 'r-xp')?.querySelector('.gain-notes')?.textContent).toBe('Niveau 2 atteint !');
  });

  it('says so when the day\'s solo allowance cut the politicoins, with what still pays', async () => {
    const { container } = await renderServed({ server: true, who: 'player', progress: { gained: 70, coins: 0, bonus: { daily: false, levelUp: false, levelUpCoins: 0, capped: true } } });
    raceWith({});
    act(() => { transition('race'); transition('results'); });
    await settle();
    expect([...$(container, 'r-xp')!.querySelectorAll('.gain-line')].map(l => l.textContent)).toEqual(['+70 XP']);
    expect($(container, 'r-xp')?.querySelector('.gain-notes')?.textContent).toMatch(/Plafond solo du jour atteint.*l’expérience continue.*équipe/);
  });

  it('puts a guest’s race in a pot kept on the device, up to its cap, and hands it over at sign-up (D10)', async () => {
    const { container, server } = await renderServed({ server: true });
    raceWith({});
    act(() => { transition('race'); transition('results'); });
    await settle();
    expect(server.calls.find(c => c.url === './api/progress')).toBeUndefined();
    // a win alone on the grid: the place's experience and politicoins, by the account's tables
    const xp = xpForRace({ rank: 0, field: 1, finished: true }), coins = coinsForRace({ rank: 0, field: 1, finished: true });
    expect([...$(container, 'r-xp')!.querySelectorAll('.gain-line')].map(l => l.textContent)).toEqual(['+' + xp + ' XP', '+' + coins + ' politicoins']);
    expect($(container, 'r-xp')?.querySelector('.gain-notes')?.textContent).toBe('Cagnotte invité : ' + xp + ' XP et ' + coins + ' politicoins, gardés sur cet appareil.');
    expect(getSnapshot().guestPot).toEqual({ xp, coins, races: 1 });
    expect(JSON.parse(localStorage.getItem('politikart-guest')!)).toEqual({ xp, coins, races: 1 });
    expect($(container, 'r-kart')).not.toBeNull();                 // the card needs no account
    // more races fill the pot, never past its cap, and the results say what an account would have had
    for (let i = 0; i < 20; i++) { act(() => { transition('title'); }); raceWith({}); act(() => { transition('race'); transition('results'); }); }
    await settle();
    expect(getSnapshot().guestPot).toEqual({ ...GUEST_CARRY, races: 21 });
    expect($(container, 'r-xp')?.querySelector('.gain-notes')?.textContent).toContain('Cagnotte pleine (300 XP et 300 politicoins) : avec un compte, cette course valait ' + xp + ' XP et ' + coins + ' politicoins.');
    // the select screen and the results both lead to the account screen
    fireEvent.click($(container, 'b-r-signup')!);
    expect(getState()).toBe('account');
    // signing up sends the pot and empties it
    await act(async () => { await actions.signUp('Marianne', 'république'); });
    expect(server.calls.find(c => c.url === './api/register')?.body).toEqual({ name: 'Marianne', password: 'république', carry: { ...GUEST_CARRY, races: 21 } });
    expect(getSnapshot().guestPot).toEqual({ xp: 0, coins: 0, races: 0 });
    expect(localStorage.getItem('politikart-guest')).toBeNull();
  });

  it('tells a guest on the select screen what an account unlocks, with the button, and nothing of the kind without a server', async () => {
    const { container } = await renderServed({ server: true });
    fireEvent.click($(container, 'b-play')!);
    expect($(container, 'sel-guest')?.textContent).toBe('12 autres candidat·es se débloquent avec un compte.Créer un compte pour tout garder');
    fireEvent.click($(container, 'b-sel-signup')!);
    expect(getState()).toBe('account');
  });

  it('shows a guest of the static build no pot and no invitation: there are no accounts', async () => {
    const { container } = render(<App />);
    fireEvent.click($(container, 'b-play')!);
    expect($(container, 'sel-guest')).toBeNull();
    act(() => { transition('title'); });
    raceWith({});
    act(() => { transition('race'); transition('results'); });
    expect($(container, 'r-xp')).toBeNull();
    expect($(container, 'b-r-signup')).toBeNull();
  });
});

describe('the page icons', () => {
  const APP = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

  it('link the SVG favicon, its PNG fallback and the home-screen icon, by relative hrefs to files in public/', () => {
    const doc = new DOMParser().parseFromString(readFileSync(resolve(APP, 'index.html'), 'utf8'), 'text/html');
    const links = [...doc.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]')].map(l => [l.getAttribute('rel'), l.getAttribute('type'), l.getAttribute('href')]);
    expect(links).toEqual([
      ['icon', 'image/svg+xml', './favicon.svg'],
      ['icon', 'image/png', './favicon-32.png'],
      ['apple-touch-icon', null, './apple-touch-icon.png'],
    ]);
    // relative, so the build works at / and under /Politicart/ (base './'); and the bare /favicon.ico a browser asks for exists too
    for (const f of ['favicon.svg', 'favicon-32.png', 'apple-touch-icon.png', 'favicon.ico']) expect(existsSync(resolve(APP, 'public', f)), f).toBe(true);
  });

  it('serve an SVG favicon that parses as XML, since a browser drops an icon that does not', () => {
    // a "--" inside an XML comment, for one, is a fatal error: the SVG icon then shows nothing at all
    const doc = new DOMParser().parseFromString(readFileSync(resolve(APP, 'public', 'favicon.svg'), 'utf8'), 'image/svg+xml');
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    expect(doc.documentElement.localName).toBe('svg');
    expect(doc.documentElement.getAttribute('viewBox')).toBe('0 0 64 64');
  });
});
