import type { Pokemon } from 'pokemon-showdown';
import { SimulatorError, toFormatId } from '@battlelens/core';
import type { FormatId, SideId } from '@battlelens/core';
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
  /**
   * The simulator's running number of the moment the effect started (`effectOrder`), larger for a later
   * start, so an effect that ended and started again has a different one. Kept for volatiles, side
   * conditions and statuses; the simulator does not number weather, terrain or field effects.
   */
  readonly order?: number;
  /** Protosynthesis and Quark Drive: the stat id the simulator stored as boosted, such as `atk`. */
  readonly bestStat?: string;
  /** Partial trapping: the id of the move that set it (`wrap`, `firespin`), which the shared volatile keeps as its source effect. */
  readonly source?: string;
  /** Bad poison: the number of residual damages already taken since it began or the last switch-in (the simulator's `stage`). */
  readonly stage?: number;
  /** Sleep: the moves it can still be kept from; confusion: the turns it has left. The simulator's `time`. */
  readonly time?: number;
  /** Sleep: the value `time` started at (confusion stores only `time`). The simulator's `startTime`. */
  readonly startTime?: number;
  /** A rampage (`lockedmove`): the number of turns the simulator drew for it, which `duration` does not show. */
  readonly trueDuration?: number;
  /** Slot conditions only (Wish's wisher, a delayed move's user): the `name` of the Pokémon the simulator stored as the effect's source. */
  readonly by?: string;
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

/** The set a Pokémon was created with, whatever has happened to it since. */
export interface CreatedSet {
  /** Ids, in slot order. */
  readonly moves: readonly string[];
  /** The id of the item; empty when it was given none. */
  readonly item: string;
  /** The id of the ability. */
  readonly ability: string;
  /** `null` when the set names none. */
  readonly teraType: string | null;
  readonly level: number;
  readonly evs: StatTable;
  readonly ivs: StatTable;
  /** Empty when the set names none. */
  readonly nature: string;
}

export interface PokemonTruth {
  /** The name its protocol lines call it by: the nickname when it has one, without the side and slot. */
  readonly name: string;
  /** The simulator's own fainted state; it agrees with `hp === 0`. */
  readonly fainted: boolean;
  /** Read from the stored set, never from the current moves, item or ability. */
  readonly created: CreatedSet;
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
  /** The `order` of its major status (see `EffectTruth`); absent when it has none. */
  readonly statusOrder?: number;
  /** What the simulator holds about its major status (`pokemon.statusState`); present exactly when `status` is not empty. */
  readonly statusState?: EffectTruth;
  /** The turns it has been active since it last switched in (`activeTurns`). */
  readonly activeTurns: number;
  /** The move actions it has taken since it last switched in (`activeMoveActions`). */
  readonly activeMoveActions: number;
  /** The item it last ate or used up; unchanged by Knock Off, Trick or a theft; '' when it has none or Harvest or Recycle returned it. */
  readonly lastItem: string;
  /** Whether it has eaten a berry since the battle began (its own, one taken with Bug Bite or Pluck, or one flung at it; Cud Chew sets it too); never reset. */
  readonly ateBerry: boolean;
  /** The simulator's flag; it is set only in generation 4 and earlier, so it is always false in gen9. */
  readonly itemKnockedOff: boolean;
  /** The primitive entries of the ability's state (`protean`, `busted`, `choiceLock`...), leaving out `id`, `effectOrder` and objects. */
  readonly abilityState: Readonly<Record<string, string | number | boolean>>;
  /**
   * The simulator's value exactly: the type it could Terastallize into; `false` when it temporarily cannot (it has
   * transformed into Ogerpon or Terapagos, and switching out restores it); `null` when its side has used Tera
   * (on every Pokémon of that side).
   */
  readonly canTerastallize: string | false | null;
  /** The name of its base species: the forme it was packed as, which a permanent forme change replaces (`Mimikyu-Busted` once busted). */
  readonly baseSpecies: string;
  /** Its types as the simulator stores them (not the event-driven `getTypes`). */
  readonly types: readonly string[];
  /** The `name` of the Pokémon an active Illusion shows it as, or `null`. */
  readonly illusion: string | null;
  /** The id of the last move it used, or `null`. */
  readonly lastMove: string | null;
  /** The number of times it has been attacked (Rage Fist's count). */
  readonly timesAttacked: number;
  /**
   * How many times it has switched in this battle (the simulator's `previouslySwitchedIn`, up by one for
   * every switch, drag or replacement and never reset), so a larger number than at an earlier point means
   * it came in again.
   */
  readonly switchIns: number;
  /** Its current HP. */
  readonly hp: number;
  /** Its maximum HP. */
  readonly maxHp: number;
  /** `M`, `F`, `N`, or empty when unset. */
  readonly gender: string;
  /** Whether its set is shiny. */
  readonly shiny: boolean;
  /** Whether it has taken another Pokémon's appearance and stats with Transform or Imposter. */
  readonly transformed: boolean;
  /** The species name it copied with Transform or Imposter; null when not transformed. */
  readonly transformedInto: string | null;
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
  /** How many Pokémon the side has not lost (the simulator's `pokemonLeft`). */
  readonly pokemonLeft: number;
  /** How many of its Pokémon have fainted (the simulator's `totalFainted`). */
  readonly totalFainted: number;
}

export interface BattleTruth {
  /** The battle's format id. */
  readonly format: FormatId;
  /** Effects on the whole field other than weather and terrain, by id (`trickroom`, `gravity`); format rules are left out. */
  readonly field: EffectsTruth;
  readonly weather: ({ readonly id: string } & EffectTruth) | null;
  readonly terrain: ({ readonly id: string } & EffectTruth) | null;
  readonly sides: Readonly<Record<SideId, SideTruth>>;
}

type SimEffect = Pokemon['volatiles'][string];

function effectTruth(state: SimEffect): EffectTruth {
  const numbers: {
    duration?: number; counter?: number; hp?: number; endingTurn?: number; layers?: number; order?: number;
    stage?: number; time?: number; startTime?: number; trueDuration?: number;
  } = {};
  for (const key of ['duration', 'counter', 'hp', 'endingTurn', 'layers', 'stage', 'time', 'startTime', 'trueDuration'] as const) {
    const value: unknown = state[key];
    if (typeof value === 'number') numbers[key] = value;
  }
  // The simulator numbers each effect it starts on a side or an active Pokémon (`effectOrder`, 0 when it
  // does not number it, which is also what a cleared state holds), so a restart gives a larger number.
  const order: unknown = state['effectOrder'];
  if (typeof order === 'number' && order > 0) numbers.order = order;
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

function effectsTruth(states: Readonly<Record<string, SimEffect>> | undefined, slot = false): EffectsTruth {
  const effects: Record<string, EffectTruth> = {};
  for (const [id, state] of Object.entries(states ?? {})) {
    const slotSource: unknown = slot ? state['source'] : undefined;
    const slotName: unknown = typeof slotSource === 'object' && slotSource !== null ? (slotSource as { name?: unknown }).name : undefined;
    const truth: EffectTruth = typeof slotName === 'string' ? { ...effectTruth(state), by: slotName } : effectTruth(state);
    // The ten partial-trap moves share one volatile; the simulator keeps which move set it as its source effect.
    const sourceEffect: unknown = id === 'partiallytrapped' ? state['sourceEffect'] : undefined;
    const sourceId: unknown = typeof sourceEffect === 'object' && sourceEffect !== null ? (sourceEffect as { id?: unknown }).id : undefined;
    effects[id] = typeof sourceId === 'string' ? { ...truth, source: sourceId } : truth;
  }
  return effects;
}

/** The simulator's own id for a name: lowercase letters and digits only. */
function idOf(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function createdSet(pokemon: Pokemon): CreatedSet {
  const set = pokemon.set;
  return {
    moves: set.moves.map(idOf),
    item: idOf(set.item),
    ability: idOf(set.ability),
    teraType: set.teraType ?? null,
    level: set.level,
    evs: statTable(set.evs, 'EVs'),
    ivs: statTable(set.ivs, 'IVs'),
    nature: set.nature ?? '',
  };
}

function statusOrderOf(pokemon: Pokemon): { statusOrder?: number } {
  const order = effectTruth(pokemon.statusState).order;
  return order === undefined ? {} : { statusOrder: order };
}

function abilityStateOf(pokemon: Pokemon): Record<string, string | number | boolean> {
  const state: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(pokemon.abilityState as Record<string, unknown>)) {
    if (key === 'id' || key === 'effectOrder') continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') state[key] = value;
  }
  return state;
}

function pokemonTruth(pokemon: Pokemon): PokemonTruth {
  return {
    // `pokemon.name` is the nickname or the species name; `fullname` carries the side prefix.
    name: pokemon.name,
    fainted: pokemon.fainted,
    created: createdSet(pokemon),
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
    ...(pokemon.status ? statusOrderOf(pokemon) : {}),
    ...(pokemon.status ? { statusState: effectTruth(pokemon.statusState) } : {}),
    activeTurns: pokemon.activeTurns,
    activeMoveActions: pokemon.activeMoveActions,
    lastItem: pokemon.lastItem,
    ateBerry: pokemon.ateBerry,
    itemKnockedOff: pokemon.itemKnockedOff,
    abilityState: abilityStateOf(pokemon),
    canTerastallize: pokemon.canTerastallize,
    baseSpecies: pokemon.baseSpecies.name,
    types: [...pokemon.types],
    illusion: pokemon.illusion ? pokemon.illusion.name : null,
    lastMove: pokemon.lastMove ? pokemon.lastMove.id : null,
    timesAttacked: pokemon.timesAttacked,
    switchIns: pokemon.previouslySwitchedIn,
    hp: pokemon.hp,
    maxHp: pokemon.maxhp,
    gender: pokemon.gender,
    shiny: pokemon.set.shiny === true,
    transformed: pokemon.transformed,
    transformedInto: pokemon.transformed ? pokemon.species.name : null,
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
      slotConditions: effectsTruth(side.slotConditions[0], true),
      pokemonLeft: side.pokemonLeft,
      totalFainted: side.totalFainted,
    };
  };
  // Pseudo-weather also holds the format's rules that have event handlers (`sleepclausemod`), which the
  // protocol never announces. They are told apart by the simulator's own effect type: a field effect of
  // a move is a plain `Condition`, a rule is a `Rule` (or another format effect type).
  const fieldEffects = (): EffectsTruth => {
    const effects: Record<string, EffectTruth> = {};
    for (const [id, state] of Object.entries(sim.field.pseudoWeather)) {
      const effectType: string = sim.dex.conditions.get(id).effectType;
      if (effectType === 'Condition') effects[id] = effectTruth(state);
    }
    return effects;
  };
  return simulate('reading ground truth', () => ({
    format: toFormatId(sim.format.id),
    field: fieldEffects(),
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
