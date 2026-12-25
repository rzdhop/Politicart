// Shapes of the engine's content data, as the screens read them.
//
// The engine is plain JavaScript (engine/data.js); these are the fields the
// React screens actually touch, declared here so the screens type-check
// against them rather than against whatever TypeScript infers from the
// literals. Keep them in step with data.js.

export interface CharacterStats {
  speed: number;
  accel: number;
  handling: number;
  weight: number;
}

export interface Character {
  id: string;
  name: string;
  title: string;
  quote: string;
  stats: CharacterStats;
  look: { suit: number };
  kart: number;
  livery?: string;
  power: { name: string; desc: string; cd?: number };
  /** The admin's multiplier of the power's cooldown (engine/custom.js); 1 or absent is the built-in cooldown. */
  cdMult?: number;
}

/** A character as data.js first defines it, before the admin's roster (data.js BASE). */
export interface BaseCharacter {
  name: string;
  title: string;
  quote: string;
  suit: number;
  kart: number;
  /** The built-in driving stats, which the admin's overrides fall back to. */
  stats: CharacterStats;
}

export interface Track {
  name: string;
  desc: string;
  points: [number, number][];
}

/** A full kart style, as engine/kartstyle.js defines it. */
export interface KartStyle {
  body: string;
  accent: string;
  wheels: string;
  spoiler: string;
  pods: boolean;
  number: number | null;
  sticker: string;
  exhaust: 'stock' | 'double' | 'side' | 'quad' | 'turbine';
  underglow: 'none' | 'blue' | 'red' | 'gold' | 'rainbow';
  mast: 'none' | 'antenna' | 'tricolore' | 'europe' | 'pirate';
  nose: 'stock' | 'splitter' | 'wedge' | 'bull' | 'ram';
  skin: 'flat' | 'stripes' | 'carbon' | 'camo' | 'flames';
  /** What the kart leaves behind in a race; lootbox-only, 'none' by default. */
  trail: 'none' | 'ribbon' | 'smoke' | 'sparkles' | 'confetti' | 'laser';
}

/** One character's edits in the admin's roster (and the Workshop's draft), keyed as the inputs' data-k attributes. */
export interface CustomCharacter {
  name?: string;
  title?: string;
  quote?: string;
  suit?: string;
  kart?: string;
  livery?: string;
  /** The character's kart defaults: only the fields the admin set (never the body, which is `kart`). */
  style?: Partial<KartStyle>;
  /** Driving stats the admin overrides, each 0.6..1.6; an absent one is the built-in value. */
  stats?: Partial<CharacterStats>;
  /** The power's cooldown multiplier, 0.5..2; absent is 1. */
  cdMult?: number;
}

/** The admin's settings for the whole game (server roster.js `game`); an absent field is its default. */
export interface GameSettings {
  /** A line shown to every player on the title screen, 140 characters at most. */
  announce?: string;
  /** What a race's experience is multiplied by, 0.5..5. */
  xpMult?: number;
  /** What a race's politicoins are multiplied by, 0.5..5. */
  coinMult?: number;
}

export interface CustomData {
  chars: Record<string, CustomCharacter | undefined>;
  ads: string[];
  game?: GameSettings;
}

/** A finished (or not) racer on the results screen. */
export interface Racer {
  rank: number;
  finished: boolean;
  finishTime: number;
  bestLap: number;
  powerUses: number;
  def: Character;
}
