import type { FormatId, Seed, SideId } from '@battlelens/core';
import type { BattleStats, BoostTable, CreatedSet, EffectTruth } from './truth.js';

/** The set an opposing Pokémon was created with. */
export type PositionSet = CreatedSet;

/** An effect, by the simulator's id. `exact` is what ground truth holds for it; a description made from a player's view has none. */
export interface PositionEffect {
  readonly id: string;
  /** The turn it began, where the describer knows it. */
  readonly began: number | null;
  readonly move?: string;
  readonly layers?: number;
  readonly exact?: EffectTruth;
}

/** What ground truth alone can fill for a Pokémon; a description made from a player's view leaves it out. */
export interface PositionExactState {
  /** The move actions it has taken since it last switched in. */
  readonly activeMoveActions: number;
  /** The simulator's flag; it is set only in generation 4 and earlier, so it is always false in gen9. */
  readonly itemKnockedOff: boolean;
  /** The primitive entries of its ability's state. */
  readonly abilityState: Readonly<Record<string, string | number | boolean>>;
  /** How many times it has been attacked. */
  readonly timesAttacked: number;
  /** Its types as the simulator stores them. */
  readonly types: readonly string[];
  /** The name of its base species. */
  readonly baseSpecies: string;
  /** The name of the Pokémon an Illusion shows it as, or null. */
  readonly illusion: string | null;
  /** Its stored stats before stage and other modifiers; the copied ones when it has transformed. */
  readonly stats: BattleStats;
  /** Its ability before any change, as the simulator stores it. */
  readonly baseAbility: string;
}

export interface PositionPokemon {
  readonly name: string;
  /** The forme it has now. */
  readonly species: string;
  readonly hp: { readonly numerator: number; readonly denominator: number };
  readonly fainted: boolean;
  /** Whether it is shiny; the switch details show it to a player. */
  readonly shiny: boolean;
  /** Whether it has been active at some point of this battle (every listed opposing Pokémon has); once-per-battle flags are set for it. */
  readonly appeared: boolean;
  readonly status: string;
  readonly statusBegan: number | null;
  readonly statusExact?: EffectTruth;
  /** What it holds now; '' for nothing. */
  readonly item: string;
  /**
   * The item it last ate or used up; '' when it has none or Harvest or Recycle returned it. A describer must not put a
   * knocked-off or traded item here: Knock Off, Trick and theft leave it unchanged.
   */
  readonly lastItem: string;
  /** Whether it has eaten a berry since the battle began (its own, one taken with Bug Bite or Pluck, or one flung at it; Cud Chew sets it too); never reset. */
  readonly ateBerry: boolean;
  /** The ability it has now. */
  readonly ability: string;
  readonly terastallized: string | null;
  readonly moveUses: Readonly<Record<string, number>>;
  /** The id of the last move it used, or null. */
  readonly lastMove: string | null;
  /** The species name of the Pokémon it copied with Transform or Imposter, or null. */
  readonly transformedInto: string | null;
  readonly active: boolean;
  readonly enteredTurn: number | null;
  readonly boosts: BoostTable;
  /** Of the active Pokémon; empty otherwise. */
  readonly effects: readonly PositionEffect[];
  /** Only ground truth can fill this. */
  readonly exactState?: PositionExactState;
}

/** A Pokémon of the side that is looking ahead, as its request gives it: stats, not a spread. */
export interface LookingPokemon extends PositionPokemon {
  readonly level: number;
  readonly gender: string;
  readonly maxHp: number;
  readonly stats: BattleStats;
  readonly moves: readonly { readonly id: string; readonly pp: number | null }[];
  readonly teraType: string | null;
}

export interface OpposingPokemon extends PositionPokemon {
  /** As the simulator stores it: `M`, `F`, `N`, or empty. */
  readonly gender: string;
  readonly set: PositionSet;
}

export interface PositionDescription {
  readonly format: FormatId;
  readonly turn: number;
  /** For the new battle's random numbers. */
  readonly seed: Seed;
  readonly lookingSide: SideId;
  readonly looking: {
    readonly team: readonly LookingPokemon[];
    readonly conditions: readonly PositionEffect[];
    /** What is pending on its active slot (Wish, Future Sight); a player sees it start. */
    readonly slotConditions: readonly PositionEffect[];
    /** Whether the side has used its Tera; a player sees it. */
    readonly teraUsed: boolean;
  };
  /** `team` holds the opposing Pokémon that have appeared; `left` is how many that side has left in all. */
  readonly opposing: {
    readonly team: readonly OpposingPokemon[];
    readonly left: number;
    readonly conditions: readonly PositionEffect[];
    /** What is pending on its active slot (Wish, Future Sight); a player sees it start. */
    readonly slotConditions: readonly PositionEffect[];
    /** Whether the side has used its Tera; a player sees it. */
    readonly teraUsed: boolean;
  };
  readonly weather: PositionEffect | null;
  readonly terrain: PositionEffect | null;
  readonly field: readonly PositionEffect[];
}
