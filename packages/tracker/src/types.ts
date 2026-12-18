import type { SideId } from '@battlelens/core';

/** Stat stages, each from -6 to 6. A stage the protocol never changed is 0. */
export interface TrackedBoosts {
  readonly atk: number;
  readonly def: number;
  readonly spa: number;
  readonly spd: number;
  readonly spe: number;
  readonly accuracy: number;
  readonly evasion: number;
}

/** `original` is false once the stream has shown the item or ability came from elsewhere (Trick, Thief, Skill Swap, Mummy). */
export type TrackedItem =
  | { readonly state: 'unseen' }
  | { readonly state: 'held'; readonly id: string; readonly original: boolean }
  | { readonly state: 'gone'; readonly id: string | null; readonly original: boolean }; // id: what it was, when the stream named it

export interface TrackedAbility {
  readonly id: string;
  readonly original: boolean;
}

/** What the protocol stream has shown about one Pokémon. */
export interface TrackedPokemon {
  /** The name its protocol lines call it by; unique within its side. */
  readonly name: string;
  /** The forme the first line that showed it gave. It never changes, whatever the forme becomes. */
  readonly firstSpecies: string;
  readonly level: number;
  /** `M` or `F`, or empty for a genderless Pokémon (the client's `N` is turned into empty, as the truth and the request hold it). */
  readonly gender: string;
  /** The item id it last ate or used up itself (not one knocked off or taken); empty for none, and after Harvest or Recycle.
   * Known gaps, where the stream does not say what the truth holds: Natural Gift sets the truth's `lastItem` but prints no
   * `-enditem`; a Flung Micle Berry ends with the same untagged line as the end of its boost, which is not counted, though
   * the truth sets `lastItem`; Pickup clears a target's `lastItem` silently; Cud Chew's second eating prints an `[eat]` line for a berry
   * already counted, which is wrong only if another item was used up in between; G-Max Replenish (it gives a used berry
   * back) is not in gen 9 random battles. */
  readonly lastItem: string;
  /** Whether it has eaten a berry, its own or one taken with Bug Bite or Pluck; never reset. */
  readonly ateBerry: boolean;
  /** The forme it shows while transformed (Transform, Imposter), else null; ends when it switches out or faints. */
  readonly transformedInto: string | null;
  readonly fainted: boolean;
  /** The name of the forme the stream shows, for example `Charizard-Mega-Y`. */
  readonly species: string;
  /**
   * HP as the stream gave it. For the side whose stream this is, `hp` and `maxHp` are exact. For the
   * other side the stream gives a fraction, so `maxHp` is its denominator (100 under the HP Percentage
   * Mod) and only `hp / maxHp` has a meaning.
   */
  readonly hp: number;
  readonly maxHp: number;
  /** The id of its major status (`brn`, `par`, `slp`, `frz`, `psn`, `tox`); empty when it has none. */
  readonly status: string;
  readonly boosts: TrackedBoosts;
  /**
   * The ids of the moves of its move slots that the stream has attributed to it, in the order they
   * were first shown. A Z-Move is listed as the move that was powered up when the stream settles which
   * one that was (a signature Z-Move, a status Z-Move), and is left out otherwise. The stream attributes
   * a move to the Pokémon it names, so a move used under an Illusion that was not exposed is listed for
   * the Pokémon that was imitated.
   */
  readonly moves: readonly string[];
  /** The item: not shown yet, held, or lost (eaten, knocked off, tricked away and the like). */
  readonly item: TrackedItem;
  /** The ability the stream shows; `null` until it shows one. */
  readonly ability: TrackedAbility | null;
  /** The type name it Terastallized into, for example `Water`; `null` until it has. */
  readonly teraType: string | null;
  /**
   * For each id in `moves`, how many times the stream showed it used. A move another move called
   * (Sleep Talk, Metronome), a move continued by a lock (Outrage) and Struggle are not counted.
   */
  readonly moveUses: Readonly<Record<string, number>>;
  /**
   * The turn the stream was at when it showed the Pokémon come in (switch or drag), the last time it did;
   * `null` for one the stream showed without a switch. A lead has turn 0. An Illusion reveal is not a
   * new arrival. A Baton Pass or Shed Tail switch is a new arrival, so the turn is that of the last `switch` or
   * `drag` line that brought it in, whichever move or item made the switch.
   */
  readonly enteredTurn: number | null;
  /** For `slp` and `tox`, the turn of the line that gave the status; `null` for any other status or none. */
  readonly statusBegan: number | null;
  /**
   * For `slp` and `tox`, the id of the move the line that gave the status named (`rest` for
   * `-status|…|slp|[from] move: Rest`); `null` when it named none, for any other status, or none.
   */
  readonly statusSource: string | null;
  /** The effects on it the stream showed start and not end, sorted by id; empty unless it is the active Pokémon. */
  readonly effects: readonly TrackedEffect[];
}

export interface TrackedEffect {
  /** The protocol's id: `confusion`, `substitute`, `leechseed`, `taunt`, `encore`... */
  readonly id: string;
  /** The turn of the line that started it. */
  readonly began: number;
  /** The move it is tied to where the stream names one (Encore, Disable), as an id; `null` otherwise. */
  readonly move: string | null;
}

export interface TrackedSide {
  /**
   * `null` until the stream has shown a Pokémon in the active slot, and again from the line that says
   * the active Pokémon fainted until its replacement is shown: the protocol client empties the slot.
   */
  readonly active: TrackedPokemon | null;
  /**
   * Every Pokémon of the side the stream has shown, in the order first shown, one entry per name. One
   * on the bench keeps the HP, status and moves it had when it left. `active` equals `team[activeIndex]`.
   */
  readonly team: readonly TrackedPokemon[];
  /** The index in `team` of `active`; `null` exactly when `active` is `null`. */
  readonly activeIndex: number | null;
  /** How many Pokémon the side has, as the stream's team size line says (6 until it does). */
  readonly size: number;
  /** How many entries of `team` are fainted. */
  readonly faintedCount: number;
  /**
   * How many `|faint|` lines the stream showed for the side. Unlike `faintedCount` it keeps a Pokémon that Revival
   * Blessing brought back: it is the simulator's `totalFainted`, which Supreme Overlord reads.
   */
  readonly totalFainted: number;
  /** Whether the stream has shown a Pokémon of the side Terastallize; stays true after that Pokémon faints. */
  readonly teraUsed: boolean;
  /** The ids of the side conditions in effect (entry hazards, screens and the like), sorted. */
  readonly conditions: readonly string[];
  /** The same conditions with their layers and the turn the first layer began, sorted by id; its ids are exactly `conditions`. */
  readonly conditionStates: readonly TrackedCondition[];
}

export interface TrackedCondition {
  readonly id: string;
  /** Spikes and Toxic Spikes count up with each layer; every other condition has 1. */
  readonly layers: number;
  /** The turn of the line that set the first layer; the turn the client was at when it was fed. */
  readonly began: number;
}

export interface TrackedFieldEffect {
  readonly id: string;
  /** The turn of the line that started it. */
  readonly began: number;
}

/** The battle as one protocol stream has shown it. It holds nothing the stream did not carry. */
export interface TrackedBattle {
  /** 0 until the stream announces turn 1. */
  readonly turn: number;
  /** The weather's id as the protocol and the simulator write it (`sunnyday`, `desolateland`), or `null`. */
  readonly weather: string | null;
  /** The turn of the `|-weather|` line that set it (an `[upkeep]` line does not change it); `null` exactly when `weather` is. */
  readonly weatherBegan: number | null;
  /** The terrain, by the id the simulator writes (`electricterrain`), or `null`. */
  readonly terrain: TrackedFieldEffect | null;
  /** Trick Room, Gravity and the like, sorted by id. */
  readonly fieldEffects: readonly TrackedFieldEffect[];
  readonly sides: Readonly<Record<SideId, TrackedSide>>;
}
