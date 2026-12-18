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
  /** Its stored stats before stage and other modifiers; the copied ones when it has transformed. */
  readonly stats: BattleStats;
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
  /** The id of the move that caused the status where the log names it (`rest` from `[from] move: Rest`). */
  readonly statusSource?: string;
  /**
   * For a sleep: how many times the sleeper tried to move while asleep since it fell asleep. The simulator takes one off
   * the sleep's `time` at each try (`onBeforeMove`, which prints `cant|slp`, Sleep Talk turns included), two with Early Bird.
   */
  readonly statusAttempts?: number;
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
  /** The species before a transformation or in-battle forme change (seen in the switch-in details); `species` when unset. */
  readonly baseSpecies?: string;
  /** Its ability before any change (a player sees its own in its request as `baseAbility`); unset: the set's ability. */
  readonly baseAbility?: string;
  /** Its current types (seen from `-start typechange`, Protean, Soak, Burn Up, Terastallization); unset: those of the species. */
  readonly types?: readonly string[];
  /** The name of the Pokémon its Illusion shows it as, where it has the disguise (a player knows its own); unset or null: none. */
  readonly illusion?: string | null;
  readonly active: boolean;
  readonly enteredTurn: number | null;
  readonly boosts: BoostTable;
  /** Of the active Pokémon; empty otherwise. */
  readonly effects: readonly PositionEffect[];
  /**
   * Supreme Overlord's count, 1 to 5: the fainted Pokémon of its side when it came in, which the simulator keeps in the
   * ability's state and the stream shows as `fallen1` to `fallen5`. Of the active Pokémon only; unset: none.
   */
  readonly fallen?: number;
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
    /** How many times one of its Pokémon has fainted (`|faint|` lines), a revived one still counted; see `opposing`. */
    readonly totalFainted?: number;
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
    /**
     * How many times one of its Pokémon has fainted (the `|faint|` lines, which both players see), a Pokémon revived by
     * Revival Blessing still counted: the simulator's `totalFainted`, which Supreme Overlord reads. Where it is not given,
     * `rebuild` takes the side's fainted Pokémon now, which is the same unless one was revived.
     */
    readonly totalFainted?: number;
  };
  readonly weather: PositionEffect | null;
  readonly terrain: PositionEffect | null;
  readonly field: readonly PositionEffect[];
}
