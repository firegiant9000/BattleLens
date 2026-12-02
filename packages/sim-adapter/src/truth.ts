import type { Pokemon } from 'pokemon-showdown';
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
}

export interface SideTruth {
  /** `null` until the battle has left team preview. A fainted Pokémon stays here until it is replaced. */
  readonly active: PokemonTruth | null;
  /** Side conditions: entry hazards and screens. */
  readonly conditions: EffectsTruth;
  /** What is pending on the active slot, such as a delayed move that will hit it. */
  readonly slotConditions: EffectsTruth;
}

export interface BattleTruth {
  readonly weather: ({ readonly id: string } & EffectTruth) | null;
  readonly sides: Readonly<Record<SideId, SideTruth>>;
}

type SimEffect = Pokemon['volatiles'][string];

function effectTruth(state: SimEffect): EffectTruth {
  const numbers: { duration?: number; counter?: number; hp?: number; endingTurn?: number } = {};
  for (const key of ['duration', 'counter', 'hp', 'endingTurn'] as const) {
    const value: unknown = state[key];
    if (typeof value === 'number') numbers[key] = value;
  }
  const move: unknown = state['move'];
  return typeof move === 'string' ? { ...numbers, move } : numbers;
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
      conditions: effectsTruth(side.sideConditions),
      slotConditions: effectsTruth(side.slotConditions[0]),
    };
  };
  return simulate('reading ground truth', () => ({
    weather: sim.field.weather ? { id: sim.field.weather, ...effectTruth(sim.field.weatherState) } : null,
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
