import type { Pokemon } from 'pokemon-showdown';
import { SimulatorError } from '@battlelens/core';
import type { SideId } from '@battlelens/core';
import { simulate, unwrap } from './handle.js';
import type { SimBattle } from './handle.js';

/**
 * What the simulator holds about one running effect, beyond its id. Only the fields a test has needed
 * are reported, and a field is present only when the simulator keeps it for that effect.
 */
export interface EffectTruth {
  /** Turns left, counting the current one. */
  readonly duration?: number;
  /** Protect's counter: the next consecutive use succeeds one time in this many. */
  readonly counter?: number;
  /** The id of the move the effect is tied to: Encore, Disable, a choice lock, a delayed move. */
  readonly move?: string;
  /** The HP a Substitute has left. */
  readonly hp?: number;
  /** For a delayed move, the turn the simulator has it due. */
  readonly endingTurn?: number;
  /** Spikes and Toxic Spikes: the layers set. */
  readonly layers?: number;
  /** Protosynthesis and Quark Drive: the stat id the simulator stored as boosted, such as `atk`. */
  readonly bestStat?: string;
}

export interface StatTable {
  readonly hp: number;
  readonly atk: number;
  readonly def: number;
  readonly spa: number;
  readonly spd: number;
  readonly spe: number;
}

export interface BoostTable {
  readonly atk: number;
  readonly def: number;
  readonly spa: number;
  readonly spd: number;
  readonly spe: number;
  readonly accuracy: number;
  readonly evasion: number;
}

/** Running effects by id, for example `{ encore: { move: 'protect', duration: 2 } }`. */
export type EffectsTruth = Readonly<Record<string, EffectTruth>>;

export interface MoveTruth {
  readonly id: string;
  readonly pp: number;
  readonly maxPp: number;
}

export interface PokemonTruth {
  /** The name of its current forme, for example `Charizard-Mega-Y`. */
  readonly species: string;
  /** The id of the held item; empty when it holds nothing. */
  readonly item: string;
  /** The type it has Terastallized into, or `null`. */
  readonly terastallized: string | null;
  /** In slot order. */
  readonly moves: readonly MoveTruth[];
  readonly volatiles: EffectsTruth;
  /** Its level. */
  readonly level: number;
  /** The id of its current ability. */
  readonly ability: string;
  /**
   * The id of the ability of its forme when nothing has replaced it. Mummy, or an ability copied by
   * Transform, changes `ability` only; a Mega Evolution changes both.
   */
  readonly baseAbility: string;
  /** The nature its set names; empty when the set names none. */
  readonly nature: string;
  /** The effort values of its set. */
  readonly evs: StatTable;
  /** The individual values of its set. */
  readonly ivs: StatTable;
  /** Its stat stages. */
  readonly boosts: BoostTable;
  /** The id of its major status; empty when it has none. */
  readonly status: string;
  /** Its current HP. */
  readonly hp: number;
  /** Its maximum HP. */
  readonly maxHp: number;
  /** `M`, `F`, `N`, or empty when unset. */
  readonly gender: string;
  /** Whether it has taken another Pokémon's appearance and stats with Transform or Imposter. */
  readonly transformed: boolean;
  /**
   * Its stats before stat stages and other modifiers, as the simulator stores them. For a transformed
   * Pokémon they are the copied ones, which its own level, set and species do not give.
   */
  readonly stats: BattleStats;
}

/** The five stats other than HP. */
export interface BattleStats {
  readonly atk: number;
  readonly def: number;
  readonly spa: number;
  readonly spd: number;
  readonly spe: number;
}

export interface SideTruth {
  /** `null` until the battle has left team preview. A fainted Pokémon stays here until it is replaced. */
  readonly active: PokemonTruth | null;
  /** Every Pokémon of the side, the active one included, in the simulator's current order. */
  readonly team: readonly PokemonTruth[];
  /** Side conditions: entry hazards and screens. */
  readonly conditions: EffectsTruth;
  /** What is pending on the active slot, such as a delayed move that will hit it. */
  readonly slotConditions: EffectsTruth;
}

export interface BattleTruth {
  readonly weather: ({ readonly id: string } & EffectTruth) | null;
  readonly terrain: ({ readonly id: string } & EffectTruth) | null;
  readonly sides: Readonly<Record<SideId, SideTruth>>;
}

type SimEffect = Pokemon['volatiles'][string];

function effectTruth(state: SimEffect): EffectTruth {
  const numbers: { duration?: number; counter?: number; hp?: number; endingTurn?: number; layers?: number } = {};
  for (const key of ['duration', 'counter', 'hp', 'endingTurn', 'layers'] as const) {
    const value: unknown = state[key];
    if (typeof value === 'number') numbers[key] = value;
  }
  const move: unknown = state['move'];
  const bestStat: unknown = state['bestStat'];
  return {
    ...numbers,
    ...(typeof move === 'string' ? { move } : {}),
    ...(typeof bestStat === 'string' ? { bestStat } : {}),
  };
}

function statTable(table: Readonly<Record<string, number>> | undefined, kind: 'EVs' | 'IVs'): StatTable {
  const read = (key: string): number => {
    const value = table?.[key];
    if (value === undefined) throw new SimulatorError(`the simulator's ${kind} have no ${key} entry`);
    return value;
  };
  return { hp: read('hp'), atk: read('atk'), def: read('def'), spa: read('spa'), spd: read('spd'), spe: read('spe') };
}

function effectsTruth(states: Readonly<Record<string, SimEffect>> | undefined): EffectsTruth {
  const effects: Record<string, EffectTruth> = {};
  for (const [id, state] of Object.entries(states ?? {})) effects[id] = effectTruth(state);
  return effects;
}

function pokemonTruth(pokemon: Pokemon): PokemonTruth {
  return {
    species: pokemon.species.name,
    item: pokemon.item,
    terastallized: pokemon.terastallized ?? null,
    moves: pokemon.moveSlots.map((slot) => ({ id: slot.id, pp: slot.pp, maxPp: slot.maxpp })),
    volatiles: effectsTruth(pokemon.volatiles),
    level: pokemon.level,
    ability: pokemon.ability,
    baseAbility: pokemon.baseAbility,
    nature: pokemon.set.nature ?? '',
    evs: statTable(pokemon.set.evs, 'EVs'),
    ivs: statTable(pokemon.set.ivs, 'IVs'),
    boosts: {
      atk: pokemon.boosts.atk,
      def: pokemon.boosts.def,
      spa: pokemon.boosts.spa,
      spd: pokemon.boosts.spd,
      spe: pokemon.boosts.spe,
      accuracy: pokemon.boosts.accuracy,
      evasion: pokemon.boosts.evasion,
    },
    status: pokemon.status,
    hp: pokemon.hp,
    maxHp: pokemon.maxhp,
    gender: pokemon.gender,
    transformed: pokemon.transformed,
    stats: {
      atk: pokemon.storedStats.atk,
      def: pokemon.storedStats.def,
      spa: pokemon.storedStats.spa,
      spd: pokemon.storedStats.spd,
      spe: pokemon.storedStats.spe,
    },
  };
}

/**
 * Ground truth about the battle as it stands: both sides, hidden information included. It is for tests
 * and benchmarks, never for analysis code. It reads stored state only and runs no simulator event, so
 * reading cannot change what happens next.
 */
export function truthOf(battle: SimBattle): BattleTruth {
  const sim = unwrap(battle);
  const sideTruth = (id: SideId): SideTruth => {
    const side = sim.getSide(id);
    // The simulator's type says an active slot always holds a Pokémon; during team preview it holds null.
    const active: Pokemon | null | undefined = side.active[0];
    return {
      active: active ? pokemonTruth(active) : null,
      team: side.pokemon.map(pokemonTruth),
      conditions: effectsTruth(side.sideConditions),
      slotConditions: effectsTruth(side.slotConditions[0]),
    };
  };
  return simulate('reading ground truth', () => ({
    weather: sim.field.weather ? { id: sim.field.weather, ...effectTruth(sim.field.weatherState) } : null,
    terrain: sim.field.terrain ? { id: sim.field.terrain, ...effectTruth(sim.field.terrainState) } : null,
    sides: { p1: sideTruth('p1'), p2: sideTruth('p2') },
  }));
}

/**
 * The request the simulator has sent `side` and that still stands, as the JSON text of the protocol's
 * `|request|` message, or `null` when the side has none. It holds that side's private information only.
 * A side that is waiting has a request too, one that says so.
 */
export function requestOf(battle: SimBattle, side: SideId): string | null {
  const request = unwrap(battle).getSide(side).activeRequest;
  return request ? JSON.stringify(request) : null;
}
