// The UI store: what the React screens read, and the actions they call.
//
// A thin external store over the engine. The screens never touch `G` or the
// machine directly; they read one immutable snapshot through useUi() and call
// the actions below, which do what the single-file game's button handlers
// did -- in the same order -- and then publish a new snapshot. The machine is
// still the source of truth for `state`: the store subscribes to it at load
// and mirrors every accepted transition.
//
// Everything in the snapshot is menu state. Nothing here updates during a
// race: the HUD is driven imperatively by game.js from the engine's frame
// payload, on purpose (see the plan's 60 fps finding and stage 13).
import { useSyncExternalStore } from 'react';

import * as account from '../engine/account.js';
import { initAudio, isMuted, toggleMute as toggleAudioMute } from '../engine/audio.js';
import { beginDraft, clearDraft, getDraft, importDraft, setRoster } from '../engine/custom.js';
import { cleanPot, coinsForRace, emptyOwned, GOAL_COINS, GOAL_XP, PICKUP_CAP, potAfter } from '../engine/catalog.js';
import { clearTryOn, garageSeen, getGarage, getTryOn, markGarageSeen, resetGarage, setGarage, setOwned, setTryOn } from '../engine/garage.js';
import { loadBox, playOpening, skipOpening as skipBoxOpening, stopOpening } from '../engine/boxgate.js';
import { canTransition, getState, onTransition, transition } from '../engine/machine.js';
import * as net from '../engine/net.js';
import { noteServerProtocol } from '../update.js';
import { CHARACTERS, difficultyOf, TRACKS } from '../engine/data.js';
// The race engine, behind its gate: a chunk fetched after the title is on screen (engine/racegate.js).
import { applyGodCommand, isNetRace, loadRace, netLatency, onNetResults, prebuildStatus, pressItem, pressPower, raceLoaded, requestPrebuild, startRace, streaming, useItem as engineUseItem, usePower as engineUsePower } from '../engine/racegate.js';
import { hasPreview, launch, makeThumbs, setPreview } from '../engine/stagegate.js';
import { onThumbs as onTrackThumbs, warmFigures } from '../engine/thumbs.js';
import { goalsCount } from '../engine/goals.js';
import { STARTERS, xpForRace } from '../engine/progress.js';
import { G, getPoly, togglePoly as toggleEnginePoly } from '../engine/state.js';
import type { KartStyle } from './types';

export type GameState = 'title' | 'select' | 'tracks' | 'admin' | 'countdown' | 'race' | 'paused' | 'results' | 'lobby' | 'account' | 'garage' | 'dashboard' | 'shop' | 'lootbox';
export type TeamId = 'bleu' | 'rouge';

/**
 * One player in a team-race room, as the game server describes it. A god (the
 * admin, DEC-030) has no team. `style` is their Garage edits as the server
 * kept them (cleaned, owned), so the lobby can name their trail (DEC-036).
 */
export interface LobbyPlayer { id: string; name: string; team: TeamId | null; charId: string; ready: boolean; userId?: string | null; level?: number | null; guest?: boolean; god?: boolean; style?: Partial<KartStyle> }
/** A team-race room: its code, host, circuit and players (DEC-014). */
export interface RoomView { code: string; host: string | null; trackIdx: number; phase: 'lobby' | 'race'; players: LobbyPlayer[] }
/** One line of the friend list: a friend, or a request either way. */
export interface Friend { id: string; name: string; level: number; status: 'friend' | 'incoming' | 'outgoing'; online: boolean; room: string | null }
/** An invitation into a friend's room. */
export interface Invite { from: { id: string; name: string }; code: string }
/** The connection to the game server. */
export interface NetView {
  status: 'idle' | 'connecting' | 'reconnecting' | 'open' | 'closed'; id: string | null; room: RoomView | null; error: string | null;
  friends: Friend[]; invite: Invite | null; notice: string | null;
}
/** What an account holds beyond the commons (engine/catalog.js): candidate ids, part keys ('wheels:gold'), trail ids. */
export interface Owned { chars: string[]; parts: string[]; trails: string[] }
/**
 * An account's race and economy counters, as the server keeps them
 * (apps/server/src/economy.js normaliseStats). The best lap and time are per
 * circuit id, in seconds; a profile may carry a partial or empty object, so
 * read it through statsOf().
 */
export interface Stats {
  races: number; wins: number; podiums: number; finished: number; dnf: number; solo: number; team: number; teamWins: number;
  boxes: number; coinsEarned: number; coinsSpent: number;
  /** Politibox openings in a row that gave only politicoins: the guarantee's counter (catalog.js PITY_AT). */
  pity: number;
  bestLap: Record<string, number>; bestTime: Record<string, number>; byChar: Record<string, number>;
  drops: Record<string, number>; lastDaily: string | null; lastRaceAt: number | null;
  /** The last ten Politibox drops, newest first (economy.js RECENT_DROPS); absent on a profile from before the bundle. */
  recent?: RecentDrop[];
}
/** One of the last Politibox drops as the server's stats keep it. */
export interface RecentDrop { kind: DropKind; id?: string; grade?: Grade; amount?: number; at: number }
/** How much of the catalogue an account holds (engine/catalog.js collection). */
export interface Collection { have: number; total: number; pct: number }
/** A friend's figures, as GET /api/stats/friends lists them. */
export interface FriendStats { id: string; name: string; level: number; stats: Partial<Stats>; collection: Collection }
/**
 * An account as the server describes it (engine/progress.js profileOf):
 * `unlocked` is what it may drive, `reachable` what its level lets it buy
 * (DEC-034), `coins` its politicoins, `owned` its inventory, `stats` its counters.
 */
export interface Profile {
  id: string; name: string; xp: number; level: number; xpInto: number; xpNext: number;
  reachable: string[]; unlocked: string[]; coins: number; owned: Owned; stats: Partial<Stats>; admin?: true;
}

const COUNTERS = ['races', 'wins', 'podiums', 'finished', 'dnf', 'solo', 'team', 'teamWins', 'boxes', 'coinsEarned', 'coinsSpent', 'pity'] as const;
const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const numbers = (v: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  if (v && typeof v === 'object') for (const [k, n] of Object.entries(v as Record<string, unknown>)) if (typeof n === 'number' && Number.isFinite(n)) out[k] = n;
  return out;
};

/** A profile's stats with every counter present: zeros and empty tables for whatever the server left out. */
export function statsOf(s: Partial<Stats> | null | undefined): Stats {
  const src = (s ?? {}) as Record<string, unknown>;
  const out = {} as Record<string, unknown>;
  for (const k of COUNTERS) out[k] = count(src[k]);
  out.bestLap = numbers(src.bestLap); out.bestTime = numbers(src.bestTime); out.byChar = numbers(src.byChar); out.drops = numbers(src.drops);
  out.lastDaily = typeof src.lastDaily === 'string' ? src.lastDaily : null;
  out.lastRaceAt = typeof src.lastRaceAt === 'number' ? src.lastRaceAt : null;
  return out as unknown as Stats;
}
/** The bonuses a race paid on top (economy.js settleRace). */
export interface Bonus {
  daily: boolean; levelUp: boolean; levelUpCoins: number;
  /** The run's own lines (DEC-064); absent from a server older than them. */
  pickups?: number; goals?: number; goalXp?: number; goalCoins?: number; streak?: number; streakCoins?: number;
  /** Whether the day's solo allowance (catalog.js SOLO_DAILY_COINS) cut this race's politicoins. */
  capped?: boolean;
  /** What the solo level multiplied the place's pay by (data.js DIFFICULTY.gain); absent from a server older than the levels. */
  level?: number;
}
/** What the account API answers (engine/account.js). */
type AuthReply = { ok: boolean; status: number; error?: string; token?: string; profile?: Profile; gained?: number; coins?: number; bonus?: Bonus; ticket?: string; unpaid?: boolean };

/** What the last race earned, for the results screen: experience, politicoins (daily and level-up bonuses included), a level, candidates. */
export interface Gain {
  gained: number; coins: number; daily: boolean; levelUpCoins: number; level: number; levelUp: boolean; unlockedNow: string[];
  /** The run's own lines (DEC-064): coins picked on the road, goals reached and what they paid, the podium streak and its bonus. */
  pickups: number; goals: number; goalXp: number; goalCoins: number; streak: number; streakCoins: number;
  /** Whether the day's solo allowance cut this race's politicoins: the results say so. */
  capped: boolean;
  /** What the solo level multiplied the place's pay by: 1 when it changed nothing. */
  mult: number;
}

/** The kart this screen drives in the race on screen (or the last one): its candidate and the full style it was built with. */
export interface RaceKart { charId: string; style: KartStyle }

/** A circuit's thumbnail on the circuits screen (engine/thumbs.js): on its way, rendered (with its canvas), or the placeholder for good. */
export interface TrackThumb { state: 'pending' | 'ready' | 'static'; canvas: HTMLCanvasElement | null }
/** A team race's connection as the pause screen shows it (netrace.js netLatency): round trip (null before the first pong) and render delay, ms. */
export interface NetLatency { rtt: number | null; delay: number }

export type Grade = 'common' | 'rare' | 'mythic' | 'incredible';
export type DropKind = 'char' | 'part' | 'trail' | 'coins';
/** What a Politibox held (engine/catalog.js rollBox): politicoins, or an item, refunded when it was already owned. */
export type Drop =
  | { kind: 'coins'; amount: number }
  | { kind: 'char' | 'part' | 'trail'; id: string; grade: Grade; duplicate: boolean; refund: number };
/** Where the opening is, for the DOM half (the library's RevealStage); `tease` is the rarity build-up, `next` the pause between two openings of a bundle. */
export type RevealPhase = 'idle' | 'opening' | 'tease' | 'burst' | 'reveal' | 'next';
export type ShopTab = 'box' | 'chars' | 'parts';
/** The screens the Garage opens from (DEC-072). */
export type GarageFrom = 'select' | 'title' | 'shop' | 'results';
/**
 * The Boutique: where it was opened from, the tab on show, the last call's
 * outcome, and the Politibox being opened: every drop of the run (one, or
 * the bundle's five), the one on screen (`drop` = `drops[index]`) and its phase.
 */
export interface ShopView { from: 'title' | 'select' | 'garage'; tab: ShopTab; busy: boolean; error: string | null; notice: string | null; drop: Drop | null; drops: Drop[]; index: number; phase: RevealPhase }
type ShopReply = { ok: boolean; status: number; error?: string; profile?: Profile; drop?: Drop; drops?: Drop[] };
export type AdminStatus = 'idle' | 'saved';
/** What the roster API answers (engine/account.js fetchRoster / saveRoster). */
type RosterReply = { ok: boolean; status: number; error?: string; field?: string; roster?: unknown };

// ---- The admin's dashboard (DEC-030), as the server describes it (dashboard.js) ----
export interface DashUser { id: string; name: string; xp: number; level: number; coins: number; created: number; seen: number | null; banned: { at: number; reason: string } | null; online: boolean; room: string | null }
export interface DashConn { id: string; name: string; userId: string | null; guest: boolean; admin: boolean; room: string | null }
/** A kart of a race in progress, as the dashboard lists it (DEC-031). */
export interface DashKart { slot: number; name: string; charId: string; isAI: boolean; god: boolean }
export interface DashRoom extends RoomView { since: number | null; race: DashKart[] | null }
/** A god command (engine/godcmd.js, or a lobby command run by the server): `{ cmd, target?, ... }`. */
export type GodCmd = { cmd: string } & Record<string, unknown>;
/** A kart of a remembered race (dashboard.js recordRace). */
export interface DashRanked { rank: number; slot: number; name: string; charId: string; team: TeamId | null; isAI: boolean; god: boolean; finished: boolean; time: number | null; bestLap: number | null; pickups: number; userId: string | null }
/** A remembered race as the lists show it; `id` and the rest are missing on races from before they were kept in detail. */
export interface DashRecent { id?: string; at: number; code: string; trackIdx: number; duration?: number | null; humans: number; gods: number; winner: string | null; teams: { team: TeamId; points: number }[]; players?: string[]; userIds?: string[]; error?: boolean }
export interface DashRace extends DashRecent { ranking: DashRanked[] }
export interface DashDay { day: string; races: number; solo: number; players: number }
export interface DashStats {
  accounts: { total: number; banned: number; new7d: number; new24h?: number; online: number; active24h?: number; active7d?: number; active30d?: number; coins?: number };
  live: { connections: number; guests: number; rooms: number; races: number; racing?: number };
  races: { races: number; finished: number; solo: number; byTrack: Record<string, number>; recent: DashRecent[]; days?: DashDay[] };
  top: { id: string; name: string; xp: number; level: number }[];
  rich?: { id: string; name: string; coins: number }[];
  server?: { startedAt: number; uptime: number; rss: number; heap: number; store: string; node: string };
}
/** One account in full, as the admin opens it. */
export interface DashDetail { user: DashUser & { admin?: true }; owned: Owned; stats: Partial<Stats>; races: (DashRecent & { mine?: DashRanked })[] }
export type DashFilter = '' | 'online' | 'room' | 'banned' | 'new';
export type DashSort = '' | 'seen' | 'xp' | 'coins';
export type DashItemKind = 'char' | 'part' | 'trail';
/** What the dashboard screen shows: the last answers, the user search, and what is going on. */
export interface DashboardView {
  stats: DashStats | null; users: DashUser[]; total: number; connections: DashConn[]; rooms: DashRoom[];
  query: string; filter: DashFilter; sort: DashSort;
  /** The account opened in full, and the race opened in full. */
  detail: DashDetail | null; race: DashRace | null;
  busy: boolean; error: string | null; notice: string | null; updatedAt: number | null;
}
type DashReply = { ok: boolean; status: number; error?: string } & Record<string, unknown>;

export interface UiSnapshot {
  state: GameState;
  charIdx: number;
  trackIdx: number;
  /** The solo level picked on the circuits screen. */
  difficulty: Difficulty;
  /**
   * Roster portraits by character id (data URLs): a placeholder at once (the
   * kart's colour and the initials), then the engine's portrait as it lands
   * (DEC-045). The Boutique's candidate cards show the same.
   */
  thumbs: Record<string, string>;
  /** Which of `thumbs` are final portraits; a tile shows `pending` until then. */
  thumbsReady: Record<string, boolean>;
  poly: 'high' | 'low';
  muted: boolean;
  /** What the title screen's workshop button says after a save. */
  adminStatus: AdminStatus;
  /** The Workshop's save is on its way to the server. */
  adminBusy: boolean;
  /** Why the server refused the last save, shown in the Workshop. */
  adminError: string | null;
  /** Bumped whenever the workshop form must re-read the characters (open, reset). */
  formVersion: number;
  /** Bumped whenever the campaign posters change. */
  adsVersion: number;
  /** Bumped whenever the player's Garage edits change, so the form re-reads them. */
  garageVersion: number;
  /** Where the Garage was opened from, where its "Retour" leads (DEC-072): the results lead back to the title. */
  garageFrom: GarageFrom;
  /** How many parts and trails the account owned when the Garage was last opened (engine/garage.js garageSeen): the title card's "nouveautés". */
  garageSeen: number;
  /** The Boutique's fitting room (DEC-073): the part or trail worn on the podium, as {category, value}; null when none. */
  tryOn: { category: string; value: string } | null;
  /** The "play on a computer" note: shown until the first race starts, then never again. */
  noteHidden: boolean;
  /** Whether the page was served by the game server, so team races are possible. */
  netAvailable: boolean;
  /** Whether the server is still being asked (the probe, then a saved session): the title holds its cards' places meanwhile. */
  netProbing: boolean;
  /** The probe has gone unanswered long enough to say so: the host is waking (the title's cards tell the player the solo is playable). */
  netWaking: boolean;
  /** With netWaking: the device itself says it has no network, so the wait is not the server's doing. */
  netOffline: boolean;
  /** Whether "C'est parti" is building the circuit: a placeholder of the race covers the menu until the countdown. */
  raceLoading: boolean;
  /** Whether the 3D stage has drawn once: its bands show a placeholder until then. */
  stageReady: boolean;
  net: NetView;
  /** The name shown to the other players, remembered in this browser. */
  netName: string;
  /** The last team race's results, until a solo race starts. */
  netResults: NetResults | null;
  /** The logged-in account, or null for a guest. */
  account: { token: string; profile: Profile } | null;
  /** A login or sign-up is on its way. */
  accountBusy: boolean;
  /** Why the last login or sign-up failed. */
  accountError: string | null;
  /** What the last race earned the account, until the next race starts. */
  lastGain: Gain | null;
  /** The local kart of the race on screen, for the kart card on the pause and results screens; null before the first race. */
  raceKart: RaceKart | null;
  /** The layout the race on screen was drawn with (DEC-049), for the pause screen; null before the first race. */
  raceLayout: string | null;
  /** The connection when the race was paused, null in solo play. */
  pauseNet: NetLatency | null;
  /** A team race's « Quitter la course ? » is open (the race goes on behind it: nothing pauses online). */
  quitAsk: boolean;
  /** The solo race just ended was not paid: the server had not answered at its start, or cannot be reached now (D13). */
  soloUnpaid: boolean;
  /** A guest's pot: what their solo races earned on this device, kept for the account they may create (D10). */
  guestPot: GuestPot;
  /** What the solo race just ended put in the guest's pot, and what it was worth (more, once the pot is full); null for an account. */
  guestGain: { xp: number; coins: number; worthXp: number; worthCoins: number } | null;
  /** The circuits' thumbnails by track id (engine/thumbs.js), filled in while the circuits screen shows. */
  trackThumbs: Record<string, TrackThumb>;
  /** The admin's dashboard (DEC-030). */
  dashboard: DashboardView;
  /** The admin's god console is open over the race (DEC-031). */
  godConsole: boolean;
  /** What the last god command in a solo race said (team races answer through net.notice / net.error). */
  godReply: string | null;
  /** The Boutique and the Politibox (DEC-037). */
  shop: ShopView;
  /** The friends' figures, once Compte asked for them; null until then and for a guest. */
  friendStats: FriendStats[] | null;
  /** The friend whose figures Compte shows, by id. */
  friendShown: string | null;
  /** Why the friends' figures could not be shown. */
  friendStatsError: string | null;
}

export interface NetRankRow { slot: number; name: string; charId: string; team: TeamId | null; isAI: boolean; god?: boolean; rank: number; finished: boolean; time: number | null; bestLap: number | null; points: number }
export interface NetTeamRow { team: TeamId; name: string; points: number; drivers: number[] }
/** What the server reports when a team race ends, and which slot was ours. */
export interface NetResults { ranking: NetRankRow[]; teams: NetTeamRow[]; you: number; error?: boolean }

/**
 * A localStorage key, with the value a browser saved under the key's name from
 * before the game was renamed (`kr-…`) moved under the new one on first read.
 */
function stored(key: string): string | null {
  try {
    const value = localStorage.getItem(key);
    if (value !== null) return value;
    const legacy = key.replace(/^politikart-/, 'kr-');
    const old = localStorage.getItem(legacy);
    if (old !== null) { localStorage.setItem(key, old); localStorage.removeItem(legacy); }
    return old;
  } catch { return null; }
}

/** The solo level a returning player last picked (data.js DIFFICULTY), 'normal' for a new one. */
export type Difficulty = 'easy' | 'normal' | 'hard';
/** A guest's pot (catalog.js GUEST_CARRY): what their races earned on this device, handed over when they create an account. */
export interface GuestPot { xp: number; coins: number; races: number }
function loadPot(): GuestPot { try { return cleanPot(JSON.parse(stored('politikart-guest') ?? 'null')) as GuestPot; } catch { return cleanPot(null) as GuestPot; } }
function savePot(pot: GuestPot | null) { try { if (pot) localStorage.setItem('politikart-guest', JSON.stringify(pot)); else localStorage.removeItem('politikart-guest'); } catch { /* blocked: the pot lasts as long as the page */ } }
/** Empty the guest's pot, on this device and on screen: at sign-up, and between tests. */
export function resetGuestPot() { savePot(null); set({ guestPot: cleanPot(null) as GuestPot, guestGain: null }); }
function loadDifficulty(): Difficulty { const v = stored('politikart-difficulty'); return v === 'easy' || v === 'hard' ? v : 'normal'; }
function saveDifficulty(d: Difficulty) { try { localStorage.setItem('politikart-difficulty', d); } catch { /* blocked: the level is just not remembered */ } }
// The lobby name lives under its own key, so resetting the workshop keeps it.
function loadName(): string { try { return JSON.parse(stored('politikart-net') || '{}').name || ''; } catch { return ''; } }
function saveName(name: string) { try { localStorage.setItem('politikart-net', JSON.stringify({ name })); } catch { /* storage full or blocked: the name is just not remembered */ } }
// The session token, so a returning player is still logged in. Nothing else about the account is kept here.
function loadToken(): string | null { try { return JSON.parse(stored('politikart-account') || '{}').token || null; } catch { return null; } }
function saveToken(token: string | null) { try { if (token) localStorage.setItem('politikart-account', JSON.stringify({ token })); else localStorage.removeItem('politikart-account'); } catch { /* blocked: the session lasts for this page only */ } }

/** Whether this session is the administrator's: only then is the Workshop offered (the server checks again on save). */
export function isAdmin(ui: Pick<UiSnapshot, 'account'>): boolean {
  return ui.account?.profile?.admin === true;
}

/**
 * What this player owns, for drawing and racing their kart (DEC-035): null
 * without a game server (no economy: everything goes), the account's
 * inventory, or a guest's -- the commons only.
 */
export function ownedOf(ui: Pick<UiSnapshot, 'netAvailable' | 'account'>): Owned | null {
  if (!ui.netAvailable) return null;
  return ui.account ? ui.account.profile.owned : emptyOwned();
}

/** How many parts and trails an account owns (the commons not counted); null without one (no economy, a guest). */
export function ownedCount(ui: Pick<UiSnapshot, 'netAvailable' | 'account'>): number | null {
  if (!ui.netAvailable || !ui.account) return null;
  const o = ui.account.profile.owned;
  return (o?.parts?.length ?? 0) + (o?.trails?.length ?? 0);
}

/** What the title's Garage card announces: the parts and trails won or bought since the Garage was last opened (DEC-072). */
export function garageNews(ui: Pick<UiSnapshot, 'netAvailable' | 'account' | 'garageSeen'>): number {
  const n = ownedCount(ui);
  return n === null ? 0 : Math.max(0, n - ui.garageSeen);
}

/** The candidate ids this player may drive: the account's unlocks, or the starters for a guest. */
export function unlockedOf(ui: Pick<UiSnapshot, 'account'>): string[] {
  return ui.account ? ui.account.profile.unlocked : [...STARTERS];
}

let snapshot: UiSnapshot = {
  state: getState() as GameState,
  charIdx: G.charIdx,
  trackIdx: G.trackIdx,
  difficulty: ((G as { pickedDifficulty?: Difficulty }).pickedDifficulty = loadDifficulty()),
  thumbs: {},
  thumbsReady: {},
  poly: getPoly() as 'high' | 'low',
  muted: isMuted(),
  adminStatus: 'idle',
  adminBusy: false,
  adminError: null,
  formVersion: 0,
  adsVersion: 0,
  garageVersion: 0,
  garageFrom: 'select',
  garageSeen: garageSeen(),
  tryOn: null,
  noteHidden: false,
  netAvailable: false,
  netProbing: false,
  netWaking: false,
  netOffline: false,
  raceLoading: false,
  stageReady: false,
  net: net.getNet() as NetView,
  netName: loadName(),
  netResults: null,
  account: null,
  accountBusy: false,
  accountError: null,
  lastGain: null,
  raceKart: null,
  raceLayout: null,
  pauseNet: null,
  quitAsk: false,
  soloUnpaid: false,
  guestPot: loadPot(),
  guestGain: null,
  trackThumbs: {},
  dashboard: { stats: null, users: [], total: 0, connections: [], rooms: [], query: '', filter: '', sort: '', detail: null, race: null, busy: false, error: null, notice: null, updatedAt: null },
  godConsole: false,
  godReply: null,
  shop: { from: 'title', tab: 'box', busy: false, error: null, notice: null, drop: null, drops: [], index: 0, phase: 'idle' },
  friendStats: null,
  friendShown: null,
  friendStatsError: null,
};

const listeners = new Set<() => void>();

function set(patch: Partial<UiSnapshot>) {
  snapshot = { ...snapshot, ...patch };
  for (const fn of listeners) fn();
}

export const getSnapshot = () => snapshot;

export function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** The screens' view of the game. Re-renders on every store change. */
export function useUi(): UiSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

// The machine is the source of truth for `state`; mirror it.
/** Whether the race on screen was started solo (actions.start), not by the game server. */
let soloRace = false;

/**
 * The kart this screen follows, captured from the engine when a race starts
 * (solo or team: either way the grid is built before the countdown), so the
 * screens read it from the snapshot like everything else.
 */
function captureRaceKart(): RaceKart | null {
  const k = G.player as unknown as { def?: { id: string }; style?: KartStyle } | null;
  return k?.def && k.style ? { charId: k.def.id, style: k.style } : snapshot.raceKart;
}

onTransition((to: string, from: string) => {
  const patch: Partial<UiSnapshot> = { state: to as GameState };
  if (to === 'countdown' && from !== 'paused') { patch.noteHidden = true; patch.lastGain = null; patch.godReply = null; patch.soloUnpaid = false; patch.guestGain = null; if (soloRace) requestSoloTicket(); }
  // A grid is on the track (a god entering a race mid-way joins it during the countdown, netrace.js).
  if ((to === 'countdown' || to === 'race') && from !== 'paused') { patch.raceKart = captureRaceKart(); patch.raceLayout = (G.layout as { name?: string } | null)?.name || null; }
  if (to === 'paused') patch.pauseNet = isNetRace() ? (netLatency() as NetLatency | null) : null;
  if (to !== 'race' && to !== 'countdown') patch.quitAsk = false;      // the race is over or left: nothing to quit any more
  // the circuits' figures are worked out while the roster shows, so "Choisir le circuit →" finds them ready (thumbs.js)
  if (to === 'select') warmFigures();
  // the fitting room's part comes off the moment the Boutique is left (DEC-073): a race never wears it
  if (from === 'shop' && to !== 'lootbox' && getTryOn()) { clearTryOn(); patch.tryOn = null; refreshPreview(); }
  // the lobby's player cards show the candidates' portraits: placeholders at least, the portraits once rendered (DEC-045)
  if (to === 'lobby' && !Object.keys(snapshot.thumbs).length) refreshThumbs();
  set(patch);
  // A solo race just ended: the account earns its experience (a team race's comes from the server).
  if (to === 'lobby') soloRace = false;
  if (to === 'results' && from === 'race' && soloRace) reportSoloRace();
});

net.onProtocol(noteServerProtocol);   // at every welcome: a tab that outlived a deploy learns it here, not only at page load
net.onNet((view: NetView) => {
  set({ net: view });
  // The lobby's circuit is built ahead while the players get ready (prebuild.js, DEC-055); the race itself keys on the seed.
  if (view.room && view.room.phase === 'lobby' && getState() === 'lobby') requestPrebuild(view.room.trackIdx);
});
onNetResults((r: NetResults) => set({ netResults: r }));
onTrackThumbs((view: Record<string, TrackThumb>) => set({ trackThumbs: view }));

/**
 * Tell the Garage what the player owns (DEC-035), and redraw what shows
 * their kart if that changed: the turntable and the Garage form.
 */
let ownedKey = 'null';
function applyOwned(owned: Owned | null) {
  const key = JSON.stringify(owned);
  if (key === ownedKey) return;
  ownedKey = key;
  setOwned(owned);
  refreshPreview();
  set({ garageVersion: snapshot.garageVersion + 1 });
}

/** A new profile from the server: keep it, put its inventory in force, and note what the race it follows earned. */
function takeProfile(profile: Profile, gained = 0, coins = 0, bonus: Bonus | null = null) {
  const before = snapshot.account?.profile;
  if (!snapshot.account) return;
  const patch: Partial<UiSnapshot> = { account: { token: snapshot.account.token, profile } };
  if (gained > 0 || coins > 0) {
    const had = new Set(before?.unlocked ?? []);
    patch.lastGain = {
      gained, coins, daily: !!bonus?.daily, levelUpCoins: bonus?.levelUpCoins ?? 0,
      pickups: bonus?.pickups ?? 0, goals: bonus?.goals ?? 0, goalXp: bonus?.goalXp ?? 0, goalCoins: bonus?.goalCoins ?? 0, streak: bonus?.streak ?? 0, streakCoins: bonus?.streakCoins ?? 0, capped: !!bonus?.capped, mult: bonus?.level ?? 1,
      level: profile.level, levelUp: !!before && profile.level > before.level, unlockedNow: profile.unlocked.filter(id => !had.has(id)),
    };
  }
  set(patch);
  applyOwned(profile.owned ?? null);
}

// The server says who this connection is: a fresh profile, or nobody (the session expired).
net.onProfile((profile: Profile | null, gained: number, coins: number, bonus: Bonus | null) => {
  if (!snapshot.account) return;
  if (!profile) { saveToken(null); set({ account: null, friendStats: null, friendShown: null }); applyOwned(emptyOwned()); keepCharUnlocked(); leaveWorkshopUnlessAdmin(); return; }
  takeProfile(profile, gained, coins, bonus);
  leaveWorkshopUnlessAdmin();
});

/** The ticket of the solo race on screen (D13), and which race it is for: a reply that comes after the next race started is dropped. */
let soloTicket: string | null = null, soloRaceNo = 0;
/** A solo race starts: fetch its ticket. Offline or refused, the race is played all the same and pays nothing. */
function requestSoloTicket() {
  const acc = snapshot.account; const mine = ++soloRaceNo; soloTicket = null;
  if (!acc) return;
  account.startSoloRace(acc.token, { trackId: (TRACKS as { id: string }[])[G.trackIdx]?.id ?? null, difficulty: (G as { difficulty?: string }).difficulty ?? 'normal' }, { base: remoteServer })
    .then((r: AuthReply) => { if (mine === soloRaceNo && r.ok && typeof r.ticket === 'string') soloTicket = r.ticket; });
}

/** A solo race just ended: tell the server how it went (rank, circuit, candidate, times) and keep what it paid. */
function reportSoloRace() {
  const acc = snapshot.account; const k = G.player as unknown as { rank: number; finished: boolean; finishTime: number; bestLap: number; def?: { id: string }; pickups?: number } | null; if (!k) return;
  if (!acc) { guestRace(k); return; }
  const race = {
    rank: k.rank, field: G.karts.length, finished: !!k.finished,
    trackId: (TRACKS as { id: string }[])[G.trackIdx]?.id ?? null,
    charId: k.def?.id ?? (CHARACTERS as { id: string }[])[G.charIdx]?.id ?? null,
    time: k.finished && Number.isFinite(k.finishTime) ? k.finishTime : null,
    bestLap: Number.isFinite(k.bestLap) ? k.bestLap : null,
    pickups: k.pickups ?? 0, goals: goalsCount(k),   // the run's own (DEC-064)
    ticket: soloTicket,   // the server's, from the start of this race (D13): without it nothing is paid
  };
  soloTicket = null;
  account.reportRace(acc.token, race, { base: remoteServer })
    .then((r: AuthReply) => { if (r.ok && r.profile) takeProfile(r.profile, r.gained ?? 0, r.coins ?? 0, r.bonus ?? null); set({ soloUnpaid: r.ok ? r.unpaid === true : true }); });
}

/**
 * A guest's solo race ended (D10): its worth, by the tables an account is paid with (the place at the level's
 * multiplier, the coins picked on the road, the goals), goes into the pot kept on this device, up to its cap.
 */
function guestRace(k: { rank: number; finished: boolean; pickups?: number }) {
  const field = G.karts.length, finished = !!k.finished, goals = goalsCount(k) as number;
  const level = difficultyOf((G as { difficulty?: string }).difficulty).gain as number;
  const worthXp = Math.round((xpForRace({ rank: k.rank, field, finished }) as number) * level) + goals * GOAL_XP;
  const worthCoins = Math.round((coinsForRace({ rank: k.rank, field, finished }) as number) * level) + Math.min(PICKUP_CAP, Math.max(0, Math.floor(k.pickups ?? 0))) + goals * GOAL_COINS;
  const r = potAfter(snapshot.guestPot, { xp: worthXp, coins: worthCoins }) as { pot: GuestPot; xp: number; coins: number };
  savePot(r.pot);
  set({ guestPot: r.pot, guestGain: { xp: r.xp, coins: r.coins, worthXp, worthCoins } });
}

/** After logging out (or a lost session), fall back to a candidate a guest may drive. */
function keepCharUnlocked() {
  const allowed = unlockedOf(snapshot);
  const cur = (CHARACTERS as { id: string }[])[G.charIdx];
  if (!cur || !allowed.includes(cur.id)) { G.charIdx = 0; set({ charIdx: 0 }); }
}

/** Logged in: keep the account, remember the token, put its inventory in force, and say hello on the socket so friends see us. */
function signedIn(token: string, profile: Profile) {
  saveToken(token);
  set({ account: { token, profile }, accountBusy: false, accountError: null, netName: profile.name });
  applyOwned(profile.owned ?? null);
  net.connect(socketUrl(), profile.name, token);
}

// The game server to use when the page is not served by it: set at build time
// (the Pages workflow passes the POLITIKART_SERVER_URL repository variable). Empty
// means the page's own origin, as with `npm run serve`.
const remoteServer: string = import.meta.env.VITE_POLITIKART_SERVER ?? '';
const socketUrl = () => net.serverUrl(window.location, remoteServer);

function refreshPreview() {
  if (hasPreview()) setPreview(G.charIdx);
}

/** The engine's portraits as they land (preview.js makeThumbs patches every few). */
function onThumbs(thumbs: Record<string, string>, ready: Record<string, boolean>) {
  set({ thumbs: { ...thumbs }, thumbsReady: { ...ready } });
}

/** The roster portraits: placeholders and finished ones at once, the rest on their way to onThumbs. */
function refreshThumbs() {
  const thumbs = makeThumbs(onThumbs) as Record<string, string>;
  set({ thumbs: { ...snapshot.thumbs, ...thumbs } });
}

/**
 * Put the server's roster in force, then redraw what shows the cast: the
 * roster portraits (rendered again if the roster is on screen, else on the
 * next "Jouer"), the turntable, the Garage, and the Workshop form unless the
 * admin is in the middle of editing it.
 */
function applyRoster(roster: unknown) {
  setRoster(roster);
  const patch: Partial<UiSnapshot> = { garageVersion: snapshot.garageVersion + 1 };
  if (snapshot.state === 'select' || snapshot.state === 'garage' || snapshot.state === 'shop') refreshThumbs();   // only the candidates whose look changed are rendered again
  if (snapshot.state !== 'admin') { patch.formVersion = snapshot.formVersion + 1; patch.adsVersion = snapshot.adsVersion + 1; }
  refreshPreview();
  set(patch);
}

/** Ask the game server for the cast every player gets. Unreachable or refused: the cast in force stays. */
async function refreshRoster() {
  const r: RosterReply = await account.fetchRoster({ base: remoteServer });
  if (r.ok) applyRoster(r.roster);
}

/**
 * Whether the next "Atelier" goes back to the draft the admin was saving when
 * the session expired, rather than starting a fresh one from the cast in force.
 */
let resumeDraft = false;

/** The Workshop and the dashboard are the admin's alone: once the session is not, they close. */
function leaveWorkshopUnlessAdmin() {
  if (isAdmin(snapshot)) return;
  if (getState() === 'admin' || getState() === 'dashboard') transition('title');
  set({ adminStatus: 'idle', adminBusy: false, adminError: null });
}

/** Whether the error on the dashboard is a failed refresh's: the next refresh that works clears that one, and only that one. */
let dashLoadFailed = false;

/** Change the dashboard's view. */
function dash(patch: Partial<DashboardView>) { set({ dashboard: { ...snapshot.dashboard, ...patch } }); }

/**
 * One dashboard call: the admin's token, the answer, or the failure in the
 * view. A 401 means the session is no longer the admin's: it is forgotten and
 * the admin sent to Compte, as the Workshop does.
 */
async function dashCall(fn: (token: string) => Promise<DashReply>): Promise<DashReply | null> {
  const acc = snapshot.account; if (!acc || !isAdmin(snapshot)) return null;
  const r = await fn(acc.token);
  if (r.ok) return r;
  if (r.status === 401) {
    sessionExpired();
    if (getState() === 'title') transition('account');
    set({ accountError: 'Session expirée : reconnectez-vous pour le tableau de bord.' });
    return null;
  }
  dash({ error: r.error ?? 'Erreur du serveur.', notice: null });
  return null;
}

/** The server no longer knows this token (a 401): forget it here too, as a logout would, without calling the server. */
function sessionExpired() {
  saveToken(null);
  set({ account: null, lastGain: null, netName: '', friendStats: null, friendShown: null });
  applyOwned(emptyOwned());
  net.disconnect();
  keepCharUnlocked();
  leaveWorkshopUnlessAdmin();
}

// ---- The Boutique and the Politibox (DEC-032..037) ----
/** Change the shop's view. */
function shop(patch: Partial<ShopView>) { set({ shop: { ...snapshot.shop, ...patch } }); }

/** The engine's opening phases, as the DOM half shows them. */
const REVEAL_OF: Record<string, RevealPhase> = { drop: 'opening', spin: 'opening', tease: 'tease', burst: 'burst', reveal: 'reveal', next: 'next', hold: 'reveal' };
/** A phase entered, for opening `index` of the run (0 for a single box): the card shows that opening's drop. */
const onBoxPhase = (name: string, index = snapshot.shop.index) => {
  if (getState() !== 'lootbox') return;
  const i = Math.max(0, Math.min(index, snapshot.shop.drops.length - 1));
  shop({ phase: REVEAL_OF[name] ?? 'opening', index: i, drop: snapshot.shop.drops[i] ?? snapshot.shop.drop });
};

/**
 * One shop call with the account's token: busy while it runs, and on an
 * answer the new profile put in force -- or the server's sentence shown, a
 * 401 forgetting the session as everywhere else. Resolves to the answer
 * when it succeeded.
 */
async function shopCall(fn: (token: string) => Promise<ShopReply>): Promise<ShopReply | null> {
  const acc = snapshot.account;
  if (!acc || snapshot.shop.busy) return null;
  shop({ busy: true, error: null, notice: null });
  const r = await fn(acc.token);
  shop({ busy: false });
  if (r.ok && r.profile) { takeProfile(r.profile); return r; }
  if (r.status === 401) { sessionExpired(); shop({ error: 'Session expirée : reconnectez-vous dans Compte.' }); return null; }
  shop({ error: r.error ?? 'Erreur du serveur.' });
  return null;
}

/** The probe in flight, so a second call (the tab coming back mid-probe) joins it instead of racing it. */
let detecting: Promise<void> | null = null;
let retryArmed = false;

/** The server did not answer within its time: ask again, once, when the tab is shown again or the network returns. */
function retryWhenBack() {
  if (retryArmed || typeof window === 'undefined') return;
  retryArmed = true;
  const again = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    window.removeEventListener('online', again); document.removeEventListener('visibilitychange', again);
    retryArmed = false;
    if (!snapshot.netAvailable) void actions.detectServer();
  };
  window.addEventListener('online', again); document.addEventListener('visibilitychange', again);
}

/** What the probe's answer changes: the cards, the cast in force, the saved session. */
async function serverAnswered(ok: boolean, saved: string | null, roster: Promise<RosterReply>, me: Promise<AuthReply> | null) {
  const token = ok ? saved : null;
  set({ netAvailable: ok, netProbing: !!token, netWaking: false });
  if (!ok) { applyOwned(null); return; }                       // the static build: the default cast, no accounts, no economy
  if (!snapshot.account) applyOwned(emptyOwned());             // a guest until a saved session says otherwise
  await Promise.all([
    roster.then(r => { if (r.ok) applyRoster(r.roster); }),
    token && me && me.then((r: AuthReply) => {
      if (r.ok && r.profile) signedIn(token, r.profile);
      else if (r.status === 401) saveToken(null);               // expired; a network failure keeps it for next time
    }).finally(() => set({ netProbing: false })),
  ]);
}

export const actions = {
  /** "Jouer": the portraits (placeholders at once, then rendered a frame at a time), the roster, the chosen kart on the podium. */
  play() {
    initAudio();
    keepCharUnlocked();
    set({ netResults: null });
    refreshThumbs();
    transition('select');
    setPreview(G.charIdx);
  },
  selectChar(i: number) {
    const c = (CHARACTERS as { id: string }[])[i];
    if (!c || !unlockedOf(snapshot).includes(c.id)) return;      // locked: the tile says at which level
    G.charIdx = i;
    setPreview(i);
    set({ charIdx: i });
  },
  /**
   * The arrow keys on the roster: `step` tiles on (±1 across, ±4 a row down
   * or up, the same column), wrapping round the roster. A locked tile cannot
   * be driven, as a tap on it cannot select it, so the step repeats past it
   * the same way (the next tile across, the next row down the column) to the
   * first candidate the player may drive, or stays put if there is none.
   */
  stepChar(step: number) {
    const ids = (CHARACTERS as { id: string }[]).map(c => c.id); const allowed = unlockedOf(snapshot), n = ids.length;
    if (!step || !n) return;
    for (let k = 1; k <= n; k++) {
      const i = (((G.charIdx + step * k) % n) + n) % n;
      if (i === G.charIdx) return;                      // all the way round: nothing else to drive this way
      if (allowed.includes(ids[i]!)) { actions.selectChar(i); return; }
    }
  },
  /** Pick the solo level: it applies from the next race and is remembered. */
  setDifficulty(d: Difficulty) {
    (G as { pickedDifficulty?: Difficulty }).pickedDifficulty = d; saveDifficulty(d);
    set({ difficulty: d });
  },
  selectTrack(i: number) {
    G.trackIdx = i;
    set({ trackIdx: i });
    requestPrebuild(i);   // built ahead while the player reads the cards (prebuild.js, DEC-055)
  },
  /** "Graphismes": the stage is rebuilt at the new tier (the old one disposed), and the portraits with it. */
  togglePoly() {
    const poly = toggleEnginePoly() as 'high' | 'low';
    refreshPreview();
    set({ poly });
    if (hasPreview()) refreshThumbs();
  },
  /** The title button initialises audio first; the M key, as in the original, does not. */
  toggleMute(fromButton: boolean) {
    if (fromButton) initAudio();
    toggleAudioMute();
    set({ muted: isMuted() });
  },
  /** "Atelier": the Workshop, on a fresh draft of the cast in force. Only for the admin's session. */
  openAdmin() {
    if (!isAdmin(snapshot)) return;
    if (!resumeDraft) beginDraft();
    resumeDraft = false;
    set({ formVersion: snapshot.formVersion + 1, adsVersion: snapshot.adsVersion + 1, adminError: null });
    transition('admin');
  },
  /**
   * Send the draft to the server with the account's token. Accepted, the
   * roster the server stored is put in force (then read back, as every new
   * player will get it) and the Workshop closes. Refused, the Workshop stays
   * open with the server's reason, naming the field -- except for an expired
   * session, which is forgotten and sends the admin to Compte, the draft
   * kept for when they come back.
   */
  async saveAdmin() {
    const acc = snapshot.account;
    if (snapshot.adminBusy || !acc || !isAdmin(snapshot)) return;
    set({ adminBusy: true, adminError: null });
    const r: RosterReply = await account.saveRoster(getDraft(), acc.token, { base: remoteServer });
    set({ adminBusy: false });
    if (r.ok) {
      applyRoster(r.roster);
      if (getState() === 'admin') transition('title');
      set({ adminStatus: 'saved' });
      void refreshRoster();
      return;
    }
    if (r.status === 401) {
      resumeDraft = true;
      sessionExpired();
      if (getState() === 'title') transition('account');
      set({ accountError: 'Session expirée : reconnectez-vous pour enregistrer l’Atelier.' });
      return;
    }
    const error = r.error ?? 'Enregistrement impossible.';
    set({ adminError: r.field && !error.includes(r.field) ? r.field + ' : ' + error : error });
  },
  /** Back to the default cast, in the form only: nothing changes for anyone until it is saved. */
  resetAdmin() {
    clearDraft();
    set({ formVersion: snapshot.formVersion + 1, adsVersion: snapshot.adsVersion + 1, adminError: null });
  },
  /**
   * "Importer": the text of a file "Exporter" wrote becomes the draft, cleaned
   * like any untrusted roster (custom.js normaliseRoster), and the form is
   * read again. Nothing changes for anyone until it is saved; a file that is
   * not a roster is refused with a sentence and the draft kept.
   */
  importAdmin(text: string) {
    let roster: unknown = null;
    try { roster = JSON.parse(text); } catch { /* not JSON: refused below */ }
    const known = !!roster && typeof roster === 'object' && !Array.isArray(roster) && ['chars', 'ads', 'game'].some(k => k in (roster as object));
    if (!known) { set({ adminError: 'Fichier illisible : choisissez un fichier exporté depuis l’Atelier.' }); return; }
    importDraft(roster);
    set({ formVersion: snapshot.formVersion + 1, adsVersion: snapshot.adsVersion + 1, adminError: null });
  },
  adsChanged() {
    set({ adsVersion: snapshot.adsVersion + 1 });
  },
  toTitle() { transition('title'); },
  toSelect() { transition('select'); },

  // ---- The admin's dashboard (DEC-030) ----
  /** "Tableau de bord": open it and load everything. Only for the admin's session. */
  openDashboard() {
    if (!isAdmin(snapshot)) return;
    initAudio();
    dash({ error: null, notice: null });
    transition('dashboard');
    void actions.refreshDashboard();
  },
  closeDashboard() { if (getState() === 'dashboard') transition('title'); },
  /** Reload the statistics, the user list (for the current search) and what is live. */
  async refreshDashboard() {
    if (snapshot.dashboard.busy) return;
    dash({ busy: true });
    const q = snapshot.dashboard.query;
    const [stats, users, live] = await Promise.all([
      dashCall(t => account.dashboard.stats(t, { base: remoteServer })),
      dashCall(t => account.dashboard.users(t, q, { base: remoteServer, filter: snapshot.dashboard.filter, sort: snapshot.dashboard.sort })),
      dashCall(t => account.dashboard.live(t, { base: remoteServer })),
    ]);
    const patch: Partial<DashboardView> = { busy: false };
    if (stats) { const { ok: _ok, status: _st, error: _e, ...body } = stats; patch.stats = body as unknown as DashStats; }
    if (users) { patch.users = (users.users as DashUser[]) ?? []; patch.total = typeof users.total === 'number' ? users.total : patch.users.length; }
    if (live) { patch.connections = (live.connections as DashConn[]) ?? []; patch.rooms = (live.rooms as DashRoom[]) ?? []; }
    // an action's error stays on screen until the next action: the periodic refresh only stamps the time
    if (stats && users && live) { patch.updatedAt = Date.now(); if (dashLoadFailed) { patch.error = null; dashLoadFailed = false; } }
    else dashLoadFailed = true;
    dash(patch);
  },
  /** Filter the user list by a part of a name, a state and an order, then reload it. */
  async searchUsers(q: string, filter: DashFilter = snapshot.dashboard.filter, sort: DashSort = snapshot.dashboard.sort) {
    dash({ query: q.trim(), filter, sort });
    const r = await dashCall(t => account.dashboard.users(t, snapshot.dashboard.query, { base: remoteServer, filter, sort }));
    if (r) { const users = (r.users as DashUser[]) ?? []; dash({ users, total: typeof r.total === 'number' ? r.total : users.length, error: null }); }
  },
  /** Open one account in full: its inventory, its stats, its races. */
  async openUser(id: string) {
    const r = await dashCall(t => account.dashboard.user(t, id, { base: remoteServer }));
    if (r) { const { ok: _ok, status: _st, error: _e, ...body } = r; dash({ detail: body as unknown as DashDetail, error: null }); }
  },
  closeUser() { dash({ detail: null }); },
  /** Open one remembered race with its ranking. */
  async openRace(id: string) {
    const r = await dashCall(t => account.dashboard.race(t, id, { base: remoteServer }));
    if (r) dash({ race: r.race as DashRace, error: null });
  },
  closeRace() { dash({ race: null }); },
  /** Give account `id` a candidate, a part or a trail, or take it back; the open account then shows its new inventory. */
  async giveItem(id: string, kind: DashItemKind, item: string, give = true) {
    const r = await dashCall(t => (give ? account.dashboard.grantItem : account.dashboard.revokeItem)(t, id, kind, item, { base: remoteServer }));
    if (!r) return;
    dash({ notice: r.changed === false ? (give ? 'Ce compte l’avait déjà.' : 'Ce compte ne l’avait pas.') : give ? 'Offert : le joueur est prévenu s’il est en ligne.' : 'Repris.', error: null });
    if (snapshot.dashboard.detail?.user.id === id) await actions.openUser(id);
  },
  /** Give account `id` `amount` experience. */
  async grantXp(id: string, amount: number) {
    if (!Number.isSafeInteger(amount) || amount < 0) { dash({ error: 'Un nombre entier de points d’expérience.', notice: null }); return; }
    const r = await dashCall(t => account.dashboard.grantXp(t, id, amount, { base: remoteServer }));
    if (!r) return;
    dash({ notice: amount.toLocaleString('fr-FR') + ' XP donnés.', error: null });
    if (snapshot.dashboard.detail?.user.id === id) await actions.openUser(id);
    await actions.refreshDashboard();
  },
  async banUser(id: string, reason: string) {
    const r = await dashCall(t => account.dashboard.ban(t, id, reason.trim(), { base: remoteServer }));
    if (r) { dash({ notice: 'Compte banni.', error: null }); await actions.refreshDashboard(); }
  },
  async unbanUser(id: string) {
    const r = await dashCall(t => account.dashboard.unban(t, id, { base: remoteServer }));
    if (r) { dash({ notice: 'Bannissement levé.', error: null }); await actions.refreshDashboard(); }
  },
  /** Close every session of an account: it has to log in again. */
  async logoutUser(id: string) {
    const r = await dashCall(t => account.dashboard.logoutUser(t, id, { base: remoteServer }));
    if (r) { dash({ notice: 'Sessions fermées.', error: null }); await actions.refreshDashboard(); }
  },
  async closeRoom(code: string) {
    const r = await dashCall(t => account.dashboard.closeRoom(t, code, { base: remoteServer }));
    if (r) { dash({ notice: 'Salle ' + code + ' fermée.', error: null }); await actions.refreshDashboard(); }
  },
  async kickConnection(id: string) {
    const r = await dashCall(t => account.dashboard.kick(t, id, { base: remoteServer }));
    if (r) { dash({ notice: 'Connexion fermée.', error: null }); await actions.refreshDashboard(); }
  },
  /** Give account `id` `amount` politicoins (the server caps it at 100 000); the list then shows the new balance. */
  async grantCoins(id: string, amount: number) {
    if (!Number.isSafeInteger(amount) || amount === 0) { dash({ error: 'Un nombre entier de politicoins (négatif pour en reprendre).', notice: null }); return; }
    // the balance before, to say what a debit really took: the server never takes more than the account holds
    const held = (snapshot.dashboard.detail?.user.id === id ? snapshot.dashboard.detail.user : snapshot.dashboard.users.find(x => x.id === id))?.coins;
    const r = await dashCall(t => account.dashboard.grantCoins(t, id, amount, { base: remoteServer }));
    if (!r) return;
    const u = r.user as { name?: string; coins?: number } | undefined;
    const moved = amount < 0 && typeof held === 'number' && typeof u?.coins === 'number' ? held - u.coins : Math.abs(amount);
    dash({ notice: moved.toLocaleString('fr-FR') + (amount < 0 ? ' politicoins repris' : ' politicoins crédités') + (u?.name ? ' à ' + u.name : '') + (typeof u?.coins === 'number' ? ' (solde ' + u.coins.toLocaleString('fr-FR') + ').' : '.'), error: null });
    if (snapshot.dashboard.detail?.user.id === id) await actions.openUser(id);
    await actions.refreshDashboard();
  },
  /**
   * Any command on room `code`, from the dashboard (DEC-031): start, track,
   * kick, team, char in the lobby; every god command in a race.
   */
  async roomCommand(code: string, cmd: GodCmd) {
    const r = await dashCall(t => account.dashboard.command(t, code, cmd, { base: remoteServer }));
    if (r) { dash({ notice: String(r.text ?? 'Fait.'), error: null }); await actions.refreshDashboard(); }
  },
  /**
   * A god command from the race or the lobby on screen (DEC-031). In a team
   * race, or in a room, the server runs it (and checks it is the admin); in
   * a solo race the admin's own engine does, on the spot.
   */
  godCommand(cmd: GodCmd) {
    if (!isAdmin(snapshot)) return;
    const st = getState();
    if (isNetRace() || (st === 'lobby' && snapshot.net.room)) { net.clearMessages(); set({ godReply: null }); net.godCmd(null, cmd); return; }
    if (st !== 'race' && st !== 'countdown' && st !== 'paused') return;
    const r = applyGodCommand(cmd, G.player) as { ok: boolean; text: string };
    set({ godReply: r.text });
  },
  /** Open or close the god console over the race (the G key, or its button). */
  toggleGodConsole() { if (isAdmin(snapshot)) set({ godConsole: !snapshot.godConsole }); },
  /** Enter room `code` as a god: the lobby opens on it, and the server seats the admin outside the teams. */
  godJoin(code: string) {
    const acc = snapshot.account; if (!acc || !isAdmin(snapshot)) return;
    initAudio();
    if (getState() === 'dashboard' || getState() === 'title') transition('lobby');
    if (getState() !== 'lobby') return;
    net.connect(socketUrl(), snapshot.netName, acc.token);
    net.godJoin(code.toUpperCase().trim(), getGarage());
  },

  /** Close the note banner (its × button); the first race's countdown would have hidden it anyway. */
  hideNote() { set({ noteHidden: true }); },

  // ---- Garage: the player's own kart ----
  /**
   * "Garage", from the roster (its default), the title's Garage card, a solo
   * race's results or the Boutique (DEC-072). Opening it notes how many parts
   * the account owns, which clears the title card's "nouveautés".
   */
  openGarage(from: GarageFrom = 'select') {
    if (!canTransition('garage')) return;
    initAudio();
    // from the Boutique that was itself opened from the Garage: just go back there, so the two never stack
    if (from === 'shop' && snapshot.shop.from === 'garage') { actions.closeShop(); return; }
    if (from !== 'shop') keepCharUnlocked();
    transition('garage');
    setPreview(G.charIdx);
    const seen = ownedCount(snapshot);
    if (seen !== null) markGarageSeen(seen);
    set({ garageFrom: from, ...(seen === null ? {} : { garageSeen: seen }) });
  },
  /** The Garage's "Retour": back where it was opened from (the results lead to the title). */
  closeGarage() {
    if (getState() !== 'garage') return;
    const to = snapshot.garageFrom === 'results' ? 'title' : snapshot.garageFrom;
    transition(to);
    if (to === 'select') keepCharUnlocked();
    setPreview(G.charIdx);
  },
  /** Change one field of the player's kart; an invalid value is ignored. */
  setGarage(key: string, value: unknown) {
    if (!setGarage(key, value)) return;
    setPreview(G.charIdx, { keepPilot: true });   // the kart alone is rebuilt
    set({ garageVersion: snapshot.garageVersion + 1 });
  },
  resetGarage() {
    resetGarage();
    setPreview(G.charIdx, { keepPilot: true });
    set({ garageVersion: snapshot.garageVersion + 1 });
  },
  /**
   * "Choisir le circuit →" and Enter: the circuit screen at once, then the
   * kart's launch behind it (preview.js; nothing under reduced motion or on a
   * still stage). A second press finds the roster gone and does nothing.
   */
  toTracks() {
    if (getState() !== 'select') return;
    transition('tracks');
    launch();
  },
  start() {
    initAudio();
    soloRace = true;
    set({ netResults: null });
    // A circuit not built ahead far enough is built now, which holds the page for a moment: the race's placeholder is
    // painted first (a frame, then a task), so the click is answered at once. Headless, and when the circuit is ready,
    // the race starts in the same breath, as before.
    if (!raceLoaded()) {
      // A click quicker than the race engine's download (engine/racegate.js): the placeholder shows until it lands, then the race starts.
      if (snapshot.raceLoading) return;
      set({ raceLoading: true });
      void loadRace().then(
        () => { set({ raceLoading: false }); if (getState() === 'tracks') actions.start(); },
        () => set({ raceLoading: false }),   // offline, or a deployment took the chunk away: the button is live again
      );
      return;
    }
    if (!streaming() || prebuildStatus()?.built) { startRace(); return; }
    if (snapshot.raceLoading) return;
    set({ raceLoading: true });
    requestAnimationFrame(() => setTimeout(() => { try { if (getState() === 'tracks') startRace(); } finally { set({ raceLoading: false }); } }, 0));
  },
  /** The 3D stage has drawn its first frame (game.js): its placeholders go. */
  stageDrawn() { if (!snapshot.stageReady) set({ stageReady: true }); },
  pause() { transition('paused'); },
  resume() { transition(G.countdown > 0 ? 'countdown' : 'race'); },
  /** Use the held item: the keyboard's Ctrl/E and the touch OBJET button. In a team race the server resolves it. */
  useItem() { if (getState() !== 'race') return; if (isNetRace()) pressItem(); else engineUseItem(G.player); },
  /** Fire the special power: the keyboard's F/Shift and the touch POUVOIR button. */
  usePower() { if (getState() !== 'race') return; if (isNetRace()) pressPower(); else engineUsePower(G.player); },
  /** Pause from the touch HUD; a team race cannot be paused. */
  pauseIfSolo() { const st = getState(); if (!isNetRace() && (st === 'race' || st === 'countdown')) transition('paused'); },

  // ---- Team races (DEC-014) ----
  /**
   * Ask the game server (this origin, or the remote one) whether it is up;
   * shows the Multijoueur and account buttons if so, puts the admin's cast
   * in force, and restores a saved session. Unreachable: the default cast.
   *
   * A sleeping host takes about a minute to wake: the probe is asked again
   * with a growing pause until something answers (net.js waitForServer). The
   * title holds the cards' places meanwhile and, past a second and a half,
   * says the server is waking and the solo is playable. A page with no game
   * server behind it (the static build) is told so at once by its host's 404
   * and shows no card; a host that answers nothing at all is given up after
   * a minute and a half, and asked again when the tab comes back or the
   * network returns.
   */
  async detectServer() {
    if (detecting) return detecting;
    const run = (async () => {
      // The title shows the cards' places while the server is asked, and until a saved session has answered, so they never flash a guest's.
      set({ netProbing: true, netWaking: false });
      // The cast and the saved session are asked for at the same time as the probe, not after it: one round trip
      // less before the roster is final and the cards show who is signed in. Their answers count only once the
      // probe has said a game server is there (the static build's 404s are dropped unread).
      const saved = loadToken();
      let roster: Promise<RosterReply> = account.fetchRoster({ base: remoteServer });
      let me: Promise<AuthReply> | null = saved ? account.me(saved, { base: remoteServer }) : null;
      const answer = await net.waitForServer({ base: remoteServer, onSlow: () => set({ netWaking: true, netOffline: typeof navigator !== 'undefined' && navigator.onLine === false }) });
      detecting = null;                                          // the probe is over; the cast and the session may still be on their way
      const ok = answer.status === 'up';
      if (ok) noteServerProtocol(answer.protocol, net.PROTOCOL);   // another protocol: this page is not the server's build (update.js)
      if (ok && snapshot.netWaking) {
        // The host was asleep when the two were asked: whatever they got was its proxy's refusal. Ask the woken server.
        roster = account.fetchRoster({ base: remoteServer });
        me = saved ? account.me(saved, { base: remoteServer }) : null;
      }
      if (answer.status === 'down') retryWhenBack();
      await serverAnswered(ok, saved, roster, me);
    })();
    detecting = run;
    return run;
  },
  /** "Multijoueur": open the lobby and connect. */
  multiplayer() {
    initAudio();
    transition('lobby');
    net.connect(socketUrl(), snapshot.netName, snapshot.account?.token ?? null);
  },
  setNetName(name: string) { saveName(name); set({ netName: name }); },
  createRoom() { if (!snapshot.account) return; net.connect(socketUrl(), snapshot.netName, snapshot.account.token); net.createRoom(getGarage()); },
  joinRoom(code: string) { net.connect(socketUrl(), snapshot.netName, snapshot.account?.token ?? null); net.joinRoom(code, getGarage()); },
  setTeam(team: TeamId) { net.setMine({ team }); },
  setChar(charId: string) { net.setMine({ charId }); },
  setReady(ready: boolean) { net.setMine({ ready }); },
  pickTrack(i: number) { net.pickTrack(i); },
  startNetRace() { initAudio(); net.startNetRace(); },
  leaveRoom() { net.leaveRoom(); },
  /** Escape or the touch ✕ in a team race: ask before leaving it (again: close the question). The race goes on meanwhile. */
  askQuit() { const st = getState(); if (isNetRace() && (st === 'race' || st === 'countdown')) set({ quitAsk: !snapshot.quitAsk, pauseNet: netLatency() as NetLatency | null }); },
  cancelQuit() { set({ quitAsk: false }); },
  /** Leave a team race for good: the server hands the kart to the AI and pays nothing; this screen goes back to the lobby (netrace.js). */
  quitNetRace() { set({ quitAsk: false }); if (isNetRace()) net.leaveRoom(); },
  /** From a team race's results back to the room. */
  backToLobby() { transition('lobby'); },
  /** Back to the title: leave the room; a guest also hangs up, an account stays online for its friends. */
  lobbyBack() {
    if (snapshot.account) { if (snapshot.net.room) net.leaveRoom(); net.clearMessages(); } else net.disconnect();
    transition('title');
  },

  // ---- Accounts and friends ----
  openAccount() { initAudio(); net.clearMessages(); set({ accountError: null }); transition('account'); },
  closeAccount() { net.clearMessages(); transition('title'); },
  /** "Créer un compte pour tout garder" (D10), from the results, the selection or the shop: the account screen, by way of the title (its only door). */
  createAccount() {
    if (getState() === 'shop') actions.closeShop();
    if (getState() !== 'title' && canTransition('title')) transition('title');
    if (getState() === 'title') actions.openAccount();
  },
  async logIn(name: string, password: string) {
    set({ accountBusy: true, accountError: null });
    const r: AuthReply = await account.login(name.trim(), password, { base: remoteServer });
    if (r.ok && r.token && r.profile) signedIn(r.token, r.profile); else set({ accountBusy: false, accountError: r.error ?? 'Connexion impossible.' });
  },
  async signUp(name: string, password: string) {
    set({ accountBusy: true, accountError: null });
    // the guest's pot goes with the registration and is emptied once the account exists (D10)
    const pot = snapshot.guestPot;
    const r: AuthReply = await account.register(name.trim(), password, { base: remoteServer, carry: pot.xp || pot.coins ? pot : null });
    if (r.ok && r.token && r.profile) { resetGuestPot(); signedIn(r.token, r.profile); } else set({ accountBusy: false, accountError: r.error ?? 'Inscription impossible.' });
  },
  /** A new password for the account: the server closes its other sessions and hands this one a new token. Resolves to whether it took. */
  async changePassword(current: string, next: string): Promise<boolean> {
    const acc = snapshot.account; if (!acc) return false;
    set({ accountBusy: true, accountError: null });
    const r: AuthReply = await account.changePassword(acc.token, current, next, { base: remoteServer });
    if (r.ok && r.token && r.profile) { signedIn(r.token, r.profile); return true; }
    set({ accountBusy: false, accountError: r.error ?? 'Changement impossible.' });
    return false;
  },
  logOut() {
    const acc = snapshot.account; if (!acc) return;
    account.logout(acc.token, { base: remoteServer });
    saveToken(null);
    resumeDraft = false;
    set({ account: null, lastGain: null, netName: '', friendStats: null, friendShown: null });
    applyOwned(emptyOwned());                                   // a guest on a server owns the commons
    net.disconnect();
    keepCharUnlocked();
    leaveWorkshopUnlessAdmin();
  },
  /** Ask the server for the friends' figures (GET /api/stats/friends); a guest has none. Resolves to what it answered. */
  async loadFriendStats(): Promise<FriendStats[] | null> {
    const acc = snapshot.account; if (!acc) return null;
    const r = await account.shop.friendStats(acc.token, { base: remoteServer }) as { ok: boolean; status: number; error?: string; friends?: FriendStats[] };
    if (r.ok) { const list = Array.isArray(r.friends) ? r.friends : []; set({ friendStats: list }); return list; }
    if (r.status === 401) { sessionExpired(); set({ accountError: 'Session expirée : reconnectez-vous.' }); return null; }
    set({ friendStats: null, friendStatsError: r.error ?? 'Statistiques indisponibles.' });
    return null;
  },
  /** "Stats" on a friend's row: show their figures, fetched afresh so a race just run counts. */
  async showFriendStats(id: string) {
    if (!snapshot.account) return;
    set({ friendShown: id, friendStatsError: null });
    const list = await actions.loadFriendStats();
    if (list && !list.some(f => f.id === id)) set({ friendShown: null, friendStatsError: 'Cette personne n’est plus dans vos ami·es.' });
  },
  hideFriendStats() { set({ friendShown: null, friendStatsError: null }); },
  addFriend(name: string) { if (name.trim()) net.addFriend(name.trim()); },
  acceptFriend(id: string) { net.acceptFriend(id); },
  removeFriend(id: string) { net.removeFriend(id); },
  inviteFriend(id: string) { net.inviteFriend(id); },
  /** Join the room a friend invited us into, from whichever menu is on screen. */
  acceptInvite() {
    const inv = snapshot.net.invite; if (!inv) return;
    net.clearInvite();
    const st = getState();
    if (st === 'tracks') transition('select');
    if (st === 'lootbox') actions.boxDone();
    if (getState() === 'garage') transition(snapshot.garageFrom === 'select' ? 'select' : 'title');
    if (getState() === 'shop') transition('title');
    if (getState() === 'select' || getState() === 'admin' || (getState() === 'results' && !isNetRace())) transition('title');
    if (getState() === 'title' || getState() === 'account' || getState() === 'dashboard') transition('lobby');
    if (getState() !== 'lobby') return;
    net.connect(socketUrl(), snapshot.netName, snapshot.account?.token ?? null);
    net.joinRoom(inv.code, getGarage());
  },
  dismissInvite() { net.clearInvite(); },

  // ---- The Boutique and the Politibox (DEC-032..037) ----
  /** "Boutique", from the title or the roster, optionally on a tab. Only where a game server runs the economy. */
  openShop(from: 'title' | 'select' | 'garage', tab?: ShopTab) {
    if (!snapshot.netAvailable || !canTransition('shop')) return;
    initAudio();
    // The candidates' cards show the roster portraits (placeholders until each is rendered).
    shop({ from, error: null, notice: null, ...(tab ? { tab } : {}) });
    loadBox().catch(() => {});   // the Politibox's chunk, fetched while the player browses: opening a box then starts at once
    refreshThumbs();
    transition('shop');
    setPreview(G.charIdx);
  },
  /**
   * A locked chip's badge in the Garage (DEC-035): back to the roster, then
   * the Boutique on `tab`, so its "Retour" lands on the roster (the machine
   * has no garage → shop edge; the player reopens the Garage from there).
   */
  shopFromGarage(tab: ShopTab) {
    if (!snapshot.netAvailable || getState() !== 'garage') return;
    // a Garage opened from the Boutique goes back there, on the tab, rather than stacking another
    if (snapshot.garageFrom === 'shop') { initAudio(); shop({ tab, error: null, notice: null }); transition('shop'); setPreview(G.charIdx); return; }
    actions.openShop('garage', tab);
  },
  /** "Retour": back where the shop was opened from. */
  closeShop() {
    if (getState() !== 'shop') return;
    shop({ error: null, notice: null });
    transition(snapshot.shop.from);
    if (snapshot.shop.from === 'select') keepCharUnlocked();
    setPreview(G.charIdx);
  },
  shopTab(tab: ShopTab) { shop({ tab, error: null, notice: null }); },
  /**
   * "Essayer": wear part `value` of `category` (or a trail, category
   * 'trail') on the podium while the Boutique shows it (DEC-073); the same
   * one again takes it off. Nothing is bought or stored.
   */
  tryOn(category: string, value: string) {
    if (getState() !== 'shop') return;
    const cur = snapshot.tryOn;
    if (cur && cur.category === category && cur.value === value) { actions.takeOff(); return; }
    if (!setTryOn(category, value)) return;
    set({ tryOn: { category, value } });
    setPreview(G.charIdx);
  },
  /** Take the fitting room's part off. */
  takeOff() {
    if (!snapshot.tryOn) return;
    clearTryOn(); set({ tryOn: null }); setPreview(G.charIdx);
  },
  /**
   * "Équiper": fit a part or trail the account owns (just bought, just won)
   * and open the Garage on it, from the Boutique or straight from the
   * Politibox's reveal (DEC-072).
   */
  equip(category: string, value: string) {
    const st = getState();
    if (st === 'lootbox') actions.boxDone();
    if (getState() !== 'shop') return;
    clearTryOn(); set({ tryOn: null });
    setGarage(category, value);
    set({ garageVersion: snapshot.garageVersion + 1 });
    actions.openGarage('shop');
  },
  /** Buy candidate `id`. The price is the server's (catalog.js): the request names the candidate only. */
  async buyChar(id: string) {
    if (await shopCall(t => account.shop.buyChar(t, id, { base: remoteServer }))) shop({ notice: 'Acquis !' });
  },
  /** Buy option `value` of part `category`; the server prices it. */
  async buyPart(category: string, value: string) {
    if (await shopCall(t => account.shop.buyPart(t, category, value, { base: remoteServer }))) shop({ notice: 'Acquis !' });
  },
  /**
   * Open a Politibox, or five at once (`count` 5, the bundle at
   * BOX_BUNDLE.price): the server charges and rolls; the opening plays on
   * the canvas, from the shop or again from the result, one reveal per drop.
   */
  async openBox(count: 1 | 5 = 1) {
    const r = await shopCall(t => account.shop.openBox(t, { count, base: remoteServer }));
    const drops = r?.drops ?? (r?.drop ? [r.drop] : []);
    if (!drops.length) return;
    const st = getState();
    if (st !== 'shop' && st !== 'lootbox') return;          // left the shop while the server answered
    shop({ drops, drop: drops[0]!, index: 0, phase: 'opening' });
    if (st === 'shop') transition('lootbox');
    playOpening(drops, { onPhase: onBoxPhase });
  },
  /** A tap on the stage: hurry the opening along (to the burst, then to the prize). */
  skipOpening() { if (getState() === 'lootbox') skipBoxOpening(); },
  /** "Retour à la boutique". */
  boxDone() {
    stopOpening();
    if (getState() === 'lootbox') transition('shop');
    shop({ phase: 'idle', drop: null, drops: [], index: 0, error: null, notice: null });
    setPreview(G.charIdx);
  },
};
