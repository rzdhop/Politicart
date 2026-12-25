// The catalogue: grades, prices, Politibox odds and ownership of candidates,
// kart part options and trails -- the politicoins economy's shared truth
// (DEC-032).
//
// Pure and DOM-free like progress.js: the game draws the shop from it and
// the server charges from it, never trusting a price or a roll a client
// sends (DEC-014). An account's inventory (`owned`) is {chars, parts, trails}
// of ids, a part being its 'category:value' key. Commons are free and never
// stored: the default option of every part and the 'none' trail are owned
// implicitly, so an empty inventory already drives a plain kart. `owned`
// null means "no economy" (the static build): ownedStyle lets everything
// through; everywhere else null owns nothing beyond the commons.
//
// Candidates: the level makes one reachable (progress.js unlockedIds), the
// price makes it owned, a Politibox win skips the level (DEC-034). Trails are
// never sold: the Politibox is their only source. The option names and the
// grades are an assumption (A-026) the human may retune here, in one place.
import { EXHAUSTS, MASTS, NOSES, SKINS, SPOILERS, STICKERS, TRAILS, UNDERGLOWS, WHEELS } from './kartstyle.js';
import { drivableIds, STARTERS, unlockLevel } from './progress.js';

export { drivableIds };

export const GRADES = Object.freeze(['common', 'rare', 'mythic', 'incredible']);
export const GRADE_LABEL = Object.freeze({ common: 'Commun', rare: 'Rare', mythic: 'Mythique', incredible: 'Incroyable' });
export const CHAR_PRICE = Object.freeze({ common: 300, rare: 800, mythic: 2000, incredible: 5000 });
export const PART_PRICE = Object.freeze({ common: 0, rare: 150, mythic: 400, incredible: 1000 });
/** What a trail costs in the shop (owner decision D11: trails are sold, not only drawn). */
export const TRAIL_PRICE = Object.freeze({ common: 0, rare: 1500, mythic: 2500, incredible: 4000 });
/** What a duplicate Politibox drop pays back, by grade. */
export const REFUND = Object.freeze({ common: 50, rare: 150, mythic: 400, incredible: 1000 });

export const BOX_PRICE = 120;
/** An account's very first Politibox, opened alone, is free (D11): the first win pays 110, ten short of one. */
export const boxPrice = (count, opened) => (count === 1 ? (opened > 0 ? BOX_PRICE : 0) : BOX_BUNDLE.price);
/**
 * The guarantee (D11): after PITY_AT - 1 openings in a row that gave only politicoins, the next one gives a part or a
 * trail, and one the account does not own as long as any is left.
 */
export const PITY_AT = 12;
/** The bundle: five openings for one price (owner's answer Q5: about 8 % off five boxes), the same odds for each. */
export const BOX_BUNDLE = Object.freeze({ count: 5, price: 550 });
/** Odds of the first draw: a candidate, a part or trail, and the rest is coins. */
export const BOX_ODDS = Object.freeze({ char: 0.02, part: 0.04 });
/** [amount, odds] of each coin drop, as a share of every opening: together they are the coins share, 1 - char - part. */
export const COIN_DROPS = Object.freeze([[30, .40], [40, .30], [60, .16], [120, .06], [500, .02]]);   // the floor is 30 (D11): no opening gives back less than a quarter of its price
/** Politicoins per finishing place, the last entry for every place beyond it. */
export const RACE_COINS = Object.freeze([60, 45, 35, 25, 18, 12]);
export const DNF_COINS = 5;
export const TEAM_WIN_COINS = 20;
/** The bonus of the first race of a (UTC) day. */
export const DAILY_COINS = 50;
/**
 * The politicoins a day of solo races pays at most (the day's bonus and a new level's come on top). A solo result is
 * the client's word, so this is what an account can mint in a day: 12 Politibox, about an hour of good racing. The
 * experience is never capped, and a team race, which the server simulates, pays in full.
 */
export const SOLO_DAILY_COINS = 1500;
/** The experience solo races give in one UTC day at most. A solo result is the client's word, and every level reached
 * pays politicoins: without this ceiling, repeated reports would climb levels without limit and defeat SOLO_DAILY_COINS. */
export const SOLO_DAILY_XP = 3000;
// The run's own rewards (DEC-064), paid by the server's settleRace beside the place:
/** Experience and politicoins for each of the run's goals reached (goals.js). */
export const GOAL_XP = 15, GOAL_COINS = 25;
/** How many goals a run sets. */
export const GOALS_PER_RUN = 3;
/** The most politicoins picked on the road that a race pays (one each): a guard on what a client reports. */
export const PICKUP_CAP = 60;
/** The podium streak: each race in a row on the podium after the first adds STREAK_STEP of the place's coins, up to STREAK_MAX steps. */
export const STREAK_STEP = 0.2, STREAK_MAX = 5;
/** The streak bonus on `base` politicoins (the place's) for a podium streak of `streak` races (this one included). */
export const streakCoins = (base, streak) => (streak >= 2 ? Math.round(base * STREAK_STEP * Math.min(STREAK_MAX, streak - 1)) : 0);
/**
 * The bonus for reaching a level: the same at every level (D11). It was 100 x level, which paid 46,400 politicoins from
 * level 2 to 30, more than the whole shop costs.
 */
export const LEVEL_UP_COINS = 150;
export const levelUpCoins = () => LEVEL_UP_COINS;

// The guest's pot (owner decision D10). A guest's races are counted on their own device: experience and politicoins
// by the same tables as an account's, up to GUEST_CARRY. Creating an account hands the pot over, and the server takes
// at most GUEST_CARRY of it: the pot is the client's word, so it is worth no more than a welcome bonus, once.
export const GUEST_CARRY = Object.freeze({ xp: 300, coins: 300 });
const whole = v => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
/** A pot as stored or sent, repaired: whole numbers from 0, capped at GUEST_CARRY, and the races it counts. */
export function cleanPot(v) {
  const o = v !== null && typeof v === 'object' ? v : {};
  return { xp: Math.min(GUEST_CARRY.xp, whole(o.xp)), coins: Math.min(GUEST_CARRY.coins, whole(o.coins)), races: Math.min(9999, whole(o.races)) };
}
/**
 * What a solo race adds to a guest's pot: `{ pot, xp, coins }`, the new pot and what this race put in it (less than
 * the race was worth once the pot is full). `xp` and `coins` are the race's worth, from progress.js and coinsForRace.
 */
export function potAfter(pot, { xp = 0, coins = 0 } = {}) {
  const from = cleanPot(pot), to = cleanPot({ xp: from.xp + whole(xp), coins: from.coins + whole(coins), races: from.races + 1 });
  return { pot: to, xp: to.xp - from.xp, coins: to.coins - from.coins };
}
/** Whether a pot holds all it can. */
export const potFull = pot => { const p = cleanPot(pot); return p.xp >= GUEST_CARRY.xp && p.coins >= GUEST_CARRY.coins; };

export const CHAR_GRADE = Object.freeze({
  victor: 'common', gege: 'common', maurice: 'common', capucine: 'common', lucie: 'common',
  patrick: 'rare', bernadette: 'rare', kevin: 'rare', gaspard: 'rare', martine: 'rare',
  odile: 'mythic', lulu: 'mythic', hubert: 'mythic', jeanmi: 'mythic',
  aymeric: 'incredible', thierry: 'incredible',
});

// option -> grade, per part category; the keys of each are exactly the
// kartstyle.js list (catalog.test.js checks both ways). Values stay English
// like every id; the French labels live in ui/kartChoices.ts.
export const PART_GRADE = Object.freeze({
  wheels: Object.freeze({ classic: 'common', chrome: 'rare', offroad: 'rare', gold: 'mythic' }),
  spoiler: Object.freeze({ none: 'common', standard: 'common', wing: 'rare' }),
  sticker: Object.freeze({ none: 'common', tricolore: 'common', rosette: 'rare', etoile: 'rare', marianne: 'mythic' }),
  exhaust: Object.freeze({ stock: 'common', double: 'rare', side: 'rare', quad: 'mythic', turbine: 'incredible' }),
  underglow: Object.freeze({ none: 'common', blue: 'rare', red: 'rare', gold: 'mythic', rainbow: 'incredible' }),
  mast: Object.freeze({ none: 'common', antenna: 'rare', tricolore: 'rare', europe: 'mythic', pirate: 'incredible' }),
  nose: Object.freeze({ stock: 'common', splitter: 'rare', wedge: 'rare', bull: 'mythic', ram: 'incredible' }),
  skin: Object.freeze({ flat: 'common', stripes: 'rare', carbon: 'rare', camo: 'mythic', flames: 'incredible' }),
});
export const TRAIL_GRADE = Object.freeze({ none: 'common', ribbon: 'rare', smoke: 'rare', sparkles: 'mythic', confetti: 'mythic', laser: 'incredible' });

/** The part categories the economy knows, in PART_GRADE order (every one is a kartstyle.js field). */
export const PART_CATEGORIES = Object.freeze(Object.keys(PART_GRADE));
/** The options of each category in the forms' display order (kartstyle.js lists). */
export const PART_OPTIONS = Object.freeze({
  wheels: WHEELS, spoiler: SPOILERS, sticker: STICKERS, exhaust: EXHAUSTS, underglow: UNDERGLOWS, mast: MASTS, nose: NOSES, skin: SKINS,
});
/** The trails in display order (kartstyle.js). */
export const TRAIL_OPTIONS = TRAILS;

const has = (o, k) => typeof k === 'string' && Object.hasOwn(o, k);
const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const strings = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string') : []);

/** The inventory key of a part option: 'wheels:gold'. */
export const partKey = (category, value) => `${category}:${value}`;

/** The {category, value} of a part key, or null unless it names a known option. */
export function parsePartKey(key) {
  if (typeof key !== 'string') return null;
  const i = key.indexOf(':');
  if (i < 0) return null;
  const category = key.slice(0, i), value = key.slice(i + 1);
  return has(PART_GRADE, category) && has(PART_GRADE[category], value) ? { category, value } : null;
}

/** The grade of a catalogue item ({kind: 'char' | 'part' | 'trail', id}; a part's id is its key), or null if unknown. */
export function gradeOf({ kind, id } = {}) {
  if (kind === 'char') return has(CHAR_GRADE, id) ? CHAR_GRADE[id] : null;
  if (kind === 'part') { const p = parsePartKey(id); return p ? PART_GRADE[p.category][p.value] : null; }
  if (kind === 'trail') return has(TRAIL_GRADE, id) ? TRAIL_GRADE[id] : null;
  return null;
}

/** What the shop charges for an item, or null when it is unknown. */
export function priceOf(item) {
  const grade = gradeOf(item);
  if (grade === null) return null;
  return item.kind === 'char' ? CHAR_PRICE[grade] : item.kind === 'trail' ? TRAIL_PRICE[grade] : PART_PRICE[grade];
}

/** What a duplicate drop of an item refunds, or null when it is unknown. */
export function refundOf(item) {
  const grade = gradeOf(item);
  return grade === null ? null : REFUND[grade];
}

/** The inventory of an account that owns nothing beyond the commons. */
export const emptyOwned = () => ({ chars: [], parts: [], trails: [] });

// Everything an inventory can hold: the candidates that are not starters,
// the part options that are not common, the trails that are not 'none'.
const PAID_CHARS = Object.freeze(Object.keys(CHAR_GRADE).filter(id => !STARTERS.includes(id)));
const PAID_PARTS = Object.freeze(PART_CATEGORIES.flatMap(cat => Object.keys(PART_GRADE[cat]).filter(v => PART_GRADE[cat][v] !== 'common').map(v => partKey(cat, v))));
const PAID_TRAILS = Object.freeze(Object.keys(TRAIL_GRADE).filter(id => id !== 'none'));

/**
 * Keep the known, storable ids of an untrusted inventory, deduplicated:
 * non-starter candidates, non-common part keys, non-'none' trails. Never
 * throws: anything that is not a plain object cleans to emptyOwned().
 */
export function cleanOwned(input) {
  const out = emptyOwned();
  if (!isPlain(input)) return out;
  const keep = (list, pool, ids) => { for (const id of ids) if (pool.includes(id) && !list.includes(id)) list.push(id); };
  keep(out.chars, PAID_CHARS, strings(input.chars));
  keep(out.parts, PAID_PARTS, strings(input.parts));
  keep(out.trails, PAID_TRAILS, strings(input.trails));
  return out;
}

/** The whole catalogue as an inventory: what the admin owns (A-031). */
export const EVERYTHING = Object.freeze({ chars: PAID_CHARS, parts: PAID_PARTS, trails: PAID_TRAILS });

/** Whether `owned` may drive candidate `id`: a starter, or in its chars. */
export const ownsChar = (owned, id) => STARTERS.includes(id) || strings(owned?.chars).includes(id);

/** Whether `owned` may wear option `value` of part `category`: a common, or its key in its parts. */
export function ownsPart(owned, category, value) {
  const grade = gradeOf({ kind: 'part', id: partKey(category, value) });
  return grade !== null && (grade === 'common' || strings(owned?.parts).includes(partKey(category, value)));
}

/** Whether `owned` may leave trail `id`: 'none', or in its trails. */
export const ownsTrail = (owned, id) => id === 'none' || (has(TRAIL_GRADE, id) && strings(owned?.trails).includes(id));

/**
 * Why candidate `id` cannot be bought, or null when it can: 'unknown',
 * 'owned' (starters included), 'level' (below unlockLevel, checked before
 * the purse) or 'coins'.
 */
export function canBuyChar(id, { level = 0, owned = null, coins = 0 } = {}) {
  const price = priceOf({ kind: 'char', id });
  if (price === null) return 'unknown';
  if (ownsChar(owned, id)) return 'owned';
  if (unlockLevel(id) > (level || 0)) return 'level';
  return coins < price ? 'coins' : null;
}

/** Why option `value` of part `category` cannot be bought, or null: 'unknown', 'common' (free already), 'owned' or 'coins'. */
export function canBuyPart(category, value, { owned = null, coins = 0 } = {}) {
  const trail = category === 'trail';   // a trail is bought like a part, at TRAIL_PRICE (D11)
  const grade = trail ? gradeOf({ kind: 'trail', id: value }) : gradeOf({ kind: 'part', id: partKey(category, value) });
  if (grade === null) return 'unknown';
  if (grade === 'common') return 'common';
  if (trail ? ownsTrail(owned, value) : ownsPart(owned, category, value)) return 'owned';
  return coins < (trail ? TRAIL_PRICE : PART_PRICE)[grade] ? 'coins' : null;
}

/**
 * A new partial style with every catalogue field `owned` does not own
 * dropped, so it falls back to the character default (DEC-035). Colours,
 * the number and the pods always pass; `owned` null (no economy) passes the
 * whole style. Expects a style cleanStyle already validated; never throws.
 */
export function ownedStyle(style, owned) {
  const out = isPlain(style) ? { ...style } : {};
  if (owned === null) return out;
  for (const cat of PART_CATEGORIES) if (Object.hasOwn(out, cat) && !ownsPart(owned, cat, out[cat])) delete out[cat];
  if (Object.hasOwn(out, 'trail') && !ownsTrail(owned, out.trail)) delete out.trail;
  return out;
}

/**
 * Politicoins for one race: by finishing place (`rank` 0 is the winner; the
 * sixth place and beyond pay the same), DNF_COINS when not `finished`, and
 * TEAM_WIN_COINS on top for the winning team of a team race.
 */
export function coinsForRace({ rank, field = 6, finished = true, teamWon = false }) {
  const r = Math.max(0, Math.min(field - 1, RACE_COINS.length - 1, Math.floor(rank || 0)));
  return (finished ? RACE_COINS[r] : DNF_COINS) + (teamWon ? TEAM_WIN_COINS : 0);
}

// The Politibox pools of the second draw: every non-starter candidate, and
// one flat list of every non-common part key and non-'none' trail (A-027).
const CHAR_POOL = PAID_CHARS.map(id => ({ kind: 'char', id }));
const PART_POOL = Object.freeze([...PAID_PARTS.map(id => ({ kind: 'part', id })), ...PAID_TRAILS.map(id => ({ kind: 'trail', id }))]);
// The coin tiers as cumulative thresholds over the coins share, rounded so
// that 0.4 + 0.3 is the 0.7 a test writes (doubles would say 0.7000000000000001).
const COINS_SHARE = 1 - BOX_ODDS.char - BOX_ODDS.part;
const COIN_CUM = COIN_DROPS.reduce((acc, [, odds]) => [...acc, Math.round(((acc[acc.length - 1] || 0) + odds) * 1e9) / 1e9], []);

/** One draw of `rng` clamped to [0, 1), so a careless source still lands in a pool. */
const unit = rng => { const u = Number(rng()); return u > 0 && u < 1 ? u : 0; };
const pick = (rng, pool) => pool[Math.min(pool.length - 1, Math.floor(unit(rng) * pool.length))];
const owns = (owned, { kind, id }) =>
  (kind === 'char' ? ownsChar(owned, id) : kind === 'trail' ? ownsTrail(owned, id) : ownsPart(owned, parsePartKey(id).category, parsePartKey(id).value));

/**
 * Open a Politibox. `rng` returns numbers in [0, 1): the first draw picks the
 * kind (BOX_ODDS, the rest coins), the second picks uniformly inside the
 * pool, or walks COIN_DROPS over the coins share (so each tier lands on its
 * share of every opening). A `duplicate` is something `owned` already has,
 * refunded REFUND[grade].
 *
 * `pity` is how many openings in a row gave only politicoins before this
 * one. At PITY_AT - 1, an opening that would give coins gives a part or a
 * trail instead (`guaranteed: true`), picked among those `owned` lacks, or
 * among all of them once it has every one (then a refunded duplicate).
 * nextPity() gives the counter after a drop.
 *
 * Pure and deterministic given `rng`; the caller charges, grants and refunds.
 */
export function rollBox(rng, owned, { pity = 0 } = {}) {
  const u = unit(rng);
  const item = u < BOX_ODDS.char + BOX_ODDS.part ? pick(rng, u < BOX_ODDS.char ? CHAR_POOL : PART_POOL) : pity >= PITY_AT - 1 ? pickMissing(rng, owned) : null;
  if (item) {
    const grade = gradeOf(item), duplicate = owns(owned, item);
    const drop = { kind: item.kind, id: item.id, grade, duplicate, refund: duplicate ? REFUND[grade] : 0 };
    if (u >= BOX_ODDS.char + BOX_ODDS.part) drop.guaranteed = true;
    return drop;
  }
  const v = unit(rng) * COINS_SHARE;
  const tier = COIN_CUM.findIndex(cum => v < cum);   // -1 only by rounding at the very top: the last tier
  return { kind: 'coins', amount: COIN_DROPS[tier < 0 ? COIN_DROPS.length - 1 : tier][0] };
}
/** A part or a trail `owned` lacks, or any of them when it has them all. */
function pickMissing(rng, owned) {
  const missing = PART_POOL.filter(item => !owns(owned, item));
  return pick(rng, missing.length ? missing : PART_POOL);
}
/** The pity counter after `drop`: back to 0 on anything but politicoins. */
export const nextPity = (pity, drop) => (drop.kind === 'coins' ? Math.min(PITY_AT - 1, Math.max(0, Math.floor(pity) || 0) + 1) : 0);

/** How much of the catalogue `owned` holds: non-starter candidates, non-common parts and trails. */
export function collection(owned) {
  const o = cleanOwned(owned);
  const have = o.chars.length + o.parts.length + o.trails.length;
  const total = PAID_CHARS.length + PAID_PARTS.length + PAID_TRAILS.length;
  return { have, total, pct: Math.round(100 * have / total) };
}
