// The weather of a race (owner decision D14): drawn from the race seed, and
// able to change while the race runs.
//
// Pure: no three, no state. A race's weather is a short list of keyframes
// over the race clock, a function of (seed, circuit, starting climate) alone.
// The seed is the one every player of a race already has (seed.js) and the
// clock is the race's own (G.time, which a team race's snapshots carry), so
// solo play, every client of a team race and a player who re-joins mid-race
// all compute the same sky from the same two numbers: nothing is sent.
//
// The weather is cosmetic: it changes the light, the sky, the lamps, the
// rain and the sheen of the road, never the grip. (If it ever does, the
// server and the clients' prediction must apply it on the same tick, and the
// protocol number must change with it.)
//
// - weatherPlan(seed, track, start) -> { keys, needs }
//     keys:  [{ t, climate }] the climate that holds from `t` (seconds of
//            race clock); the first is `start` at 0. A change is a pair of
//            keys: where it begins (the climate before, repeated) and where
//            it is complete.
//     needs: { night, rain } whether any key lights the lamps or rains, so
//            the scene builds the glows and the rain only for a race that
//            will show them.
// - weatherAt(plan, t) -> { a, b, k, night, rain, wet }
//     the two climates around `t`, the eased share of `b`, and the three
//     strengths the scene reads, each 0..1. `wet` is in closed form (it
//     rises with the rain and dries a minute after it), so a late joiner
//     sees the same road as everyone.

import { SALT_WEATHER, derive, makeRng } from './seed.js';

/** What a climate id switches on (climate.js CLIMATES carries the same flags: weather.test.js holds them together). */
export const CLIMATE_FLAGS = Object.freeze({
  dawn: Object.freeze({ night: 0, rain: 0 }), noon: Object.freeze({ night: 0, rain: 0 }), golden: Object.freeze({ night: 0, rain: 0 }),
  dusk: Object.freeze({ night: 1, rain: 0 }), night: Object.freeze({ night: 1, rain: 0 }), overcast: Object.freeze({ night: 0, rain: 1 }),
});

/** A race is about this long (s): the changes are placed along it. */
export const EXPECTED_RACE_S = 190;
/** How often a race's weather changes at least once, and, when it does, twice. */
export const CHANGE_ODDS = 0.6, SECOND_ODDS = 0.35;
/** A change takes this long (s). */
export const CHANGE_S = Object.freeze([25, 40]);
/** Where a change begins, as a share of the expected race: the first, then the second. */
export const CHANGE_AT = Object.freeze([[0.2, 0.42], [0.62, 0.8]]);
/** The road is wet this long after the rain began (s), and dry this long after it stopped. */
export const WET_IN_S = 20, WET_OUT_S = 60;

const flags = id => CLIMATE_FLAGS[id] ?? CLIMATE_FLAGS.noon;
const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const ease = k => k * k * (3 - 2 * k);

/**
 * The weather of the race `seed` on `track`, starting in `start` (the
 * layout's climate). A change goes to another of the circuit's own climates
 * (`track.climates`): each circuit keeps its signature, and its light
 * corrections (`track.dim`) cover every sky it can show. A circuit with one
 * climate, or none, never changes.
 */
export function weatherPlan(seed, track, start) {
  const first = CLIMATE_FLAGS[start] ? start : 'noon';
  const keys = [{ t: 0, climate: first }];
  const allowed = (track?.climates ?? []).filter(id => CLIMATE_FLAGS[id]);
  const rng = makeRng(derive(seed >>> 0, SALT_WEATHER));
  // every draw is made whatever the outcome, so one race's plan never depends on how many climates another circuit has
  const changes = rng.next() < CHANGE_ODDS ? (rng.next() < SECOND_ODDS ? 2 : 1) : (rng.next(), 0);
  let now = first;
  for (let i = 0; i < 2; i++) {
    const at = rng.rand(CHANGE_AT[i][0], CHANGE_AT[i][1]) * EXPECTED_RACE_S, lasts = rng.rand(CHANGE_S[0], CHANGE_S[1]), pick = rng.next();
    const others = allowed.filter(id => id !== now);
    if (i >= changes || !others.length) continue;
    const next = others[Math.floor(pick * others.length)];
    keys.push({ t: at, climate: now }, { t: at + lasts, climate: next });
    now = next;
  }
  return planOfKeys(keys);
}

/** A plan from its keys alone (`[{ t, climate }]`, in order): what it needs is read off them. */
export const planOfKeys = keys => ({ keys, needs: { night: keys.some(k => flags(k.climate).night > 0), rain: keys.some(k => flags(k.climate).rain > 0) } });

/** A plan that never changes: the title's stage, the previews, a race built without a seed. */
export const steadyPlan = climate => weatherPlan(0, null, climate);

/**
 * The weather at race time `t` (seconds; before the start counts as 0).
 * `a` and `b` are the climates around `t` and `k` the eased share of `b`
 * (`a === b` and `k === 0` outside a change).
 */
export function weatherAt(plan, t) {
  const keys = plan.keys, time = t > 0 ? t : 0;
  let i = 0;
  while (i + 1 < keys.length && keys[i + 1].t <= time) i++;
  const from = keys[i], to = keys[i + 1] ?? from;
  const k = to.climate === from.climate || to.t <= from.t ? 0 : ease(clamp01((time - from.t) / (to.t - from.t)));   // between changes the two keys are one climate
  const fa = flags(from.climate), fb = flags(to.climate);
  return {
    a: from.climate, b: to.climate, k,
    night: fa.night + (fb.night - fa.night) * k,
    rain: fa.rain + (fb.rain - fa.rain) * k,
    wet: wetAt(keys, time),
  };
}

/**
 * How wet the road is at `time`, 0..1, from the keys alone: each stretch of
 * rain wets it from where the rain sets in until WET_IN_S after it is
 * complete (a race that starts in the rain starts wet), and it dries over
 * WET_OUT_S from where the rain is gone. The largest of the stretches'
 * shares, and continuous in time.
 */
function wetAt(keys, time) {
  let wet = 0;
  for (let i = 0; i < keys.length; i++) {
    if (!flags(keys[i].climate).rain) continue;
    // this key rains: from its time to the next key that does not (the rain is gone at that key's time)
    let j = i + 1;
    while (j < keys.length && flags(keys[j].climate).rain) j++;
    // the rain sets in from the key before (where the change begins) and is complete at this one
    const begins = i === 0 ? 0 : keys[i - 1].t, gone = j < keys.length ? keys[j].t : Infinity;
    const rise = i === 0 ? 1 : clamp01((time - begins) / (keys[i].t - begins + WET_IN_S));
    const fall = time <= gone ? 1 : clamp01(1 - (time - gone) / WET_OUT_S);
    if (time >= begins) wet = Math.max(wet, rise * fall);
    i = j - 1;
  }
  return wet;
}

/**
 * What a wet road takes from the grip (owner decision D14: a little, for
 * the spice, not a different game): at its wettest a kart turns WET_TURN
 * less and a drift slides WET_SLIDE wider. The physics scales both by the
 * road's wetness (physics.js updateKart), on the server as on the clients.
 */
export const WET_TURN = 0.06, WET_SLIDE = 0.18;
