import type { Seed, SideId } from '@battlelens/core';
import { requestOf, statusOf, truthOf } from '@battlelens/sim-adapter';
import type {
  EffectTruth,
  EffectsTruth,
  LookingPokemon,
  OpposingPokemon,
  PokemonTruth,
  PositionDescription,
  PositionEffect,
  PositionPokemon,
  SideTruth,
  SimBattle,
} from '@battlelens/sim-adapter';

type Json = Record<string, unknown>;

/** `exact` is what ground truth holds; `move` and `layers` are copied from it where it has them. */
function effectOf(id: string, exact: EffectTruth): PositionEffect {
  return {
    id,
    began: null,
    exact,
    ...(exact.move !== undefined ? { move: exact.move } : {}),
    ...(exact.layers !== undefined ? { layers: exact.layers } : {}),
  };
}

function effectsOf(effects: EffectsTruth): PositionEffect[] {
  return Object.entries(effects).map(([id, exact]) => effectOf(id, exact));
}

function fieldEffectOf(truth: ({ readonly id: string } & EffectTruth) | null): PositionEffect | null {
  if (truth === null) return null;
  const { id, ...exact } = truth;
  return effectOf(id, exact);
}

/**
 * Whether the side has used its Tera. Using it sets `canTerastallize` to null on every Pokémon of the side,
 * and a Tera user that fainted has lost `terastallized`, so the side has used it when any Pokémon is
 * terastallized, or when any Pokémon has no `canTerastallize` while its created set names a Tera type.
 */
function teraUsedBy(side: SideTruth): boolean {
  // `canTerastallize === false` means "temporarily cannot" (a transformed Ogerpon or Terapagos copy), not use: only null counts.
  return side.team.some(
    (pokemon) => pokemon.terastallized !== null || (pokemon.canTerastallize === null && pokemon.created.teraType !== null),
  );
}

function positionPokemon(pokemon: PokemonTruth, active: boolean, turn: number): PositionPokemon {
  const moveUses: Record<string, number> = {};
  for (const move of pokemon.moves) {
    const used = move.maxPp - move.pp;
    if (used > 0) moveUses[move.id] = used;
  }
  return {
    name: pokemon.name,
    species: pokemon.species,
    hp: { numerator: pokemon.hp, denominator: pokemon.maxHp },
    fainted: pokemon.fainted,
    shiny: pokemon.shiny,
    appeared: pokemon.switchIns > 0,
    status: pokemon.status,
    statusBegan: null,
    ...(pokemon.statusState !== undefined ? { statusExact: pokemon.statusState } : {}),
    item: pokemon.item,
    lastItem: pokemon.lastItem,
    ateBerry: pokemon.ateBerry,
    ability: pokemon.ability,
    terastallized: pokemon.terastallized,
    moveUses,
    lastMove: pokemon.lastMove,
    transformedInto: pokemon.transformedInto,
    active,
    enteredTurn: active ? turn - pokemon.activeTurns : null,
    boosts: pokemon.boosts,
    effects: active ? effectsOf(pokemon.volatiles) : [],
    exactState: {
      activeMoveActions: pokemon.activeMoveActions,
      itemKnockedOff: pokemon.itemKnockedOff,
      abilityState: pokemon.abilityState,
      timesAttacked: pokemon.timesAttacked,
      types: pokemon.types,
      baseSpecies: pokemon.baseSpecies,
      illusion: pokemon.illusion,
      stats: pokemon.stats,
      baseAbility: pokemon.baseAbility,
    },
  };
}

/** The side's request, parsed to the parts used here. Throws unless it is an ordinary move request. */
function moveRequestOf(battle: SimBattle, side: SideId): Json {
  const text = requestOf(battle, side);
  if (text === null) throw new Error(`describeTruth: ${side} has no request`);
  const request = JSON.parse(text) as Json;
  if (request['teamPreview'] === true) throw new Error(`describeTruth: ${side} is at team preview`);
  if (request['forceSwitch'] !== undefined) throw new Error(`describeTruth: ${side} has a forced switch`);
  if (request['wait'] === true) throw new Error(`describeTruth: ${side} is waiting`);
  if (request['active'] === undefined) throw new Error(`describeTruth: ${side}'s request is not a move request`);
  return request;
}

function looking(side: SideTruth, request: Json, turn: number): PositionDescription['looking'] {
  const requestPokemon = (request['side'] as { pokemon: Json[] }).pokemon;
  const activeMoves = (request['active'] as { moves: { id: string; pp?: number }[] }[])[0]?.moves ?? [];
  if (requestPokemon.length !== side.team.length) {
    throw new Error(`describeTruth: the request lists ${requestPokemon.length} Pokémon, ground truth ${side.team.length}`);
  }
  const team = side.team.map((pokemon, i): LookingPokemon => {
    const own = requestPokemon[i] as Json;
    const ident = String(own['ident']);
    if (ident.slice(ident.indexOf(': ') + 2) !== pokemon.name) {
      throw new Error(`describeTruth: the request's Pokémon ${i} is ${ident}, ground truth's is ${pokemon.name}`);
    }
    const active = side.active !== null && pokemon.name === side.active.name;
    const slotMoves = (own['moves'] as string[]).map((id) => {
      // The active Pokémon's PP is what its request lists. Under a lock (rampage, charge, recharge, Struggle only) the
      // request lists one entry without PP, and a bench Pokémon's request lists none at all; both read ground truth,
      // which holds the same number the simulator does.
      const listed = active ? activeMoves.find((move) => move.id === id)?.pp : undefined;
      const pp = listed ?? pokemon.moves.find((move) => move.id === id)?.pp ?? null;
      return { id, pp };
    });
    return {
      ...positionPokemon(pokemon, active, turn),
      level: pokemon.level,
      gender: pokemon.gender,
      maxHp: pokemon.maxHp,
      // The request shows a transformed Pokémon's own stats; ground truth's `stats` are the copied ones.
      stats: (own['stats'] as LookingPokemon['stats']),
      moves: slotMoves,
      teraType: pokemon.created.teraType,
    };
  });
  return {
    team,
    conditions: effectsOf(side.conditions),
    slotConditions: effectsOf(side.slotConditions),
    teraUsed: teraUsedBy(side),
  };
}

function opposing(side: SideTruth, turn: number): PositionDescription['opposing'] {
  const team = side.team.map(
    (pokemon): OpposingPokemon => ({
      ...positionPokemon(pokemon, side.active !== null && pokemon.name === side.active.name, turn),
      gender: pokemon.gender,
      set: pokemon.created,
    }),
  );
  return {
    team,
    left: side.team.filter((pokemon) => !pokemon.fainted).length,
    conditions: effectsOf(side.conditions),
    slotConditions: effectsOf(side.slotConditions),
    teraUsed: teraUsedBy(side),
  };
}

/**
 * The battle as it stands, as a description read from ground truth: both whole teams with their created sets,
 * exact HP (`numerator` the HP, `denominator` the maximum), and `exact` on every effect and status.
 * For tests and benchmarks. Throws unless both sides have an ordinary move request.
 */
export function describeTruth(battle: SimBattle, lookingSide: SideId, seed: Seed): PositionDescription {
  const status = statusOf(battle);
  if (status.ended) throw new Error('describeTruth: the battle has ended');
  const requests = { p1: moveRequestOf(battle, 'p1'), p2: moveRequestOf(battle, 'p2') };
  const truth = truthOf(battle);
  const other: SideId = lookingSide === 'p1' ? 'p2' : 'p1';
  return {
    format: truth.format,
    turn: status.turn,
    seed,
    lookingSide,
    looking: looking(truth.sides[lookingSide], requests[lookingSide], status.turn),
    opposing: opposing(truth.sides[other], status.turn),
    weather: fieldEffectOf(truth.weather),
    terrain: fieldEffectOf(truth.terrain),
    field: effectsOf(truth.field),
  };
}
