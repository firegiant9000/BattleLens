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

/** What the protocol stream has shown about one Pokémon. */
export interface TrackedPokemon {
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
}

export interface TrackedSide {
  /**
   * `null` until the stream has shown a Pokémon in the active slot, and again from the line that says
   * the active Pokémon fainted until its replacement is shown: the protocol client empties the slot.
   */
  readonly active: TrackedPokemon | null;
  /** The ids of the side conditions in effect (entry hazards, screens and the like), sorted. */
  readonly conditions: readonly string[];
}

/** The battle as one protocol stream has shown it. It holds nothing the stream did not carry. */
export interface TrackedBattle {
  /** 0 until the stream announces turn 1. */
  readonly turn: number;
  /** The weather's id as the protocol and the simulator write it (`sunnyday`, `desolateland`), or `null`. */
  readonly weather: string | null;
  readonly sides: Readonly<Record<SideId, TrackedSide>>;
}
