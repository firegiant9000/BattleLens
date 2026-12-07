import { AdapterError } from '@battlelens/core';
import { calculate, Field, Generations, Move, Pokemon, toID } from '@smogon/calc';
import { COSMETIC_FORME_BASE } from './formes.js';

type Generation = ReturnType<typeof Generations.get>;
type ID = Parameters<Generation['species']['get']>[0];

export { COSMETIC_FORME_BASE } from './formes.js';

export interface CalcStats {
  readonly hp: number;
  readonly atk: number;
  readonly def: number;
  readonly spa: number;
  readonly spd: number;
  readonly spe: number;
}
/** Stat stages. Accuracy and evasion may be present and are ignored. */
export interface CalcBoosts {
  readonly atk: number;
  readonly def: number;
  readonly spa: number;
  readonly spd: number;
  readonly spe: number;
  readonly accuracy?: number;
  readonly evasion?: number;
}
export interface CalcEffect {
  readonly layers?: number;
  readonly bestStat?: string;
}
export type CalcEffects = Readonly<Record<string, CalcEffect>>;

/** One Pokémon as the simulator holds it. Ids or names are accepted for item, ability and move. */
export interface CalcPokemon {
  readonly species: string; // the simulator's name for the current forme
  readonly level: number;
  readonly item: string; // id or name; '' when it holds nothing
  readonly ability: string; // id or name
  readonly nature: string; // '' means the simulator's default, Serious
  readonly evs: CalcStats;
  readonly ivs: CalcStats;
  readonly boosts: CalcBoosts;
  readonly status: string; // '' | 'brn' | 'par' | 'psn' | 'tox' | 'slp' | 'frz'
  readonly hp: number; // current HP
  readonly terastallized: string | null;
  readonly gender: string; // 'M' | 'F' | 'N' | ''
  readonly volatiles: CalcEffects; // by id: flashfire, slowstart, unburden, protosynthesis/quarkdrive { bestStat }
  /**
   * True after Transform or Imposter. `maxHp` and `stats` are then required, because the Pokémon's own
   * level, set and species do not give the stats it copied.
   */
  readonly transformed?: boolean;
  readonly maxHp?: number;
  /** The five stats other than HP, before stat stages. Read only for a transformed Pokémon or one with `statsGiven`. */
  readonly stats?: CalcBattleStats;
  /** True when `maxHp` and `stats` give the Pokémon's stats. `evs`, `ivs` and `nature` are then not read. */
  readonly statsGiven?: boolean;
}
export interface CalcBattleStats {
  readonly atk: number;
  readonly def: number;
  readonly spa: number;
  readonly spd: number;
  readonly spe: number;
}
/** conditions by id: stealthrock, spikes { layers }, reflect, lightscreen, auroraveil, tailwind. */
export interface CalcSide {
  readonly active: CalcPokemon;
  readonly conditions: CalcEffects;
}
export interface CalcField {
  readonly weather: { readonly id: string } | null;
  readonly terrain: { readonly id: string } | null;
}

export type CalcMode = 'corrected' | 'naive';
export interface DamageQuery {
  readonly attacker: CalcSide;
  readonly defender: CalcSide;
  readonly field: CalcField;
  readonly move: string; // id or name
  readonly critical?: boolean;
  /** `corrected` is the default. `naive` exists for one test, which shows that the corrections matter. */
  readonly mode?: CalcMode;
}
export type DamageRolls =
  | { readonly kind: 'single'; readonly rolls: readonly number[] } // 16 rolls, or one value for fixed damage
  | { readonly kind: 'multi'; readonly hits: readonly (readonly number[])[] }; // one roll set per hit

const gen: Generation = Generations.get(9);

const STATUSES: ReadonlySet<string> = new Set(['brn', 'par', 'psn', 'tox', 'slp', 'frz']);
const WEATHER: Readonly<Record<string, string>> = {
  sunnyday: 'Sun',
  raindance: 'Rain',
  sandstorm: 'Sand',
  snowscape: 'Snow',
  hail: 'Hail',
  desolateland: 'Harsh Sunshine',
  primordialsea: 'Heavy Rain',
  deltastream: 'Strong Winds',
};
const TERRAIN: Readonly<Record<string, string>> = {
  electricterrain: 'Electric',
  grassyterrain: 'Grassy',
  mistyterrain: 'Misty',
  psychicterrain: 'Psychic',
};
/** Abilities whose stat change the simulator has already put into `boosts` on entry. */
const ENTRY_BOOST: ReadonlySet<string> = new Set([
  'intimidate',
  'download',
  'intrepidsword',
  'dauntlessshield',
  'embodyaspectteal',
  'embodyaspectwellspring',
  'embodyaspecthearthflame',
  'embodyaspectcornerstone',
  'supersweetsyrup',
]);

const id = (name: string): ID => toID(name) as ID;

/**
 * Reads one of the calculator's data tables by id or name. A table's `get` reads inherited keys too
 * (`constructor` gives `Object`), so an entry counts only when it carries the id that was asked for.
 */
function entry<T extends { readonly id: string; readonly name: string }>(
  table: { get(id: ID): T | undefined },
  value: string,
): T | undefined {
  const wanted = id(value);
  const found = table.get(wanted);
  return found !== undefined && found.id === wanted ? found : undefined;
}

/** The calculator's name for a simulator species name, or `null` when it has none. */
export function calcSpeciesName(name: string): string | null {
  const direct = entry(gen.species, name);
  if (direct) return direct.name;
  if (!Object.hasOwn(COSMETIC_FORME_BASE, name)) return null;
  const base = COSMETIC_FORME_BASE[name];
  if (base === undefined) return null;
  return entry(gen.species, base)?.name ?? null;
}

/** Whether the calculator can build a Pokémon from this simulator name, directly or through COSMETIC_FORME_BASE. */
export function supportsSpecies(name: string): boolean {
  return calcSpeciesName(name) !== null;
}

function unknown(kind: string, value: string): AdapterError {
  return new AdapterError('calculator-exception', `the calculator has no ${kind} "${value}"`);
}

function resolveSpecies(name: string): string {
  const resolved = calcSpeciesName(name);
  if (resolved === null) {
    throw new AdapterError('unsupported-species', `the calculator does not know the species "${name}"`);
  }
  return resolved;
}

function resolveAbility(value: string): string {
  const found = entry(gen.abilities, value);
  if (!found) throw unknown('ability', value);
  return found.name;
}

function resolveItem(value: string): string | undefined {
  if (value === '') return undefined;
  const found = entry(gen.items, value);
  if (!found) throw unknown('item', value);
  return found.name;
}

function resolveNature(value: string): string {
  const found = entry(gen.natures, value === '' ? 'Serious' : value);
  if (!found) throw unknown('nature', value);
  return found.name;
}

function resolveMove(value: string): string {
  const found = entry(gen.moves, value);
  if (!found) throw unknown('move', value);
  return found.name;
}

function resolveStatus(value: string): string {
  if (value !== '' && !STATUSES.has(value)) throw unknown('status', value);
  return value;
}

function resolveTera(value: string | null): string | undefined {
  if (value === null) return undefined;
  const found = entry(gen.types, value);
  if (!found) throw unknown('tera type', value);
  return found.name;
}

function resolveGender(value: string): string | undefined {
  if (value === '') return undefined;
  if (value !== 'M' && value !== 'F' && value !== 'N') throw unknown('gender', value);
  return value;
}

type BoostedStat = 'atk' | 'def' | 'spa' | 'spd' | 'spe';
const BOOSTED_STATS: ReadonlySet<string> = new Set(['atk', 'def', 'spa', 'spd', 'spe']);

function resolveBestStat(value: string | undefined): BoostedStat | undefined {
  if (value === undefined) return undefined;
  if (!BOOSTED_STATS.has(value)) {
    throw new AdapterError('calculator-exception', `the bestStat "${value}" is not one of atk, def, spa, spd, spe`);
  }
  return value as BoostedStat;
}

const STAT_IDS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const;

interface StatSource {
  readonly baseStats: CalcStats;
  readonly ivs: CalcStats;
}

/**
 * Base stats and IVs that make the calculator arrive at exactly the given stats, at this level, with
 * no EVs and a neutral nature. The calculator takes no stats directly, and a transformed Pokémon's
 * stats are those of another Pokémon at another level. With `x = 2 * base + iv`, a stat is
 * `floor(x * level / 100) + 5` (HP: `+ level + 10`), which reaches every value because one step of
 * `x` adds at most 1. buildPokemon checks the calculator's result, so a value this cannot reach is an
 * error and never an approximation.
 */
function statSource(level: number, maxHp: number, stats: CalcBattleStats): StatSource {
  const wanted: CalcStats = { hp: maxHp, ...stats };
  const baseStats: Record<string, number> = {};
  const ivs: Record<string, number> = {};
  for (const stat of STAT_IDS) {
    const x = Math.ceil(((wanted[stat] - (stat === 'hp' ? level + 10 : 5)) * 100) / level);
    // A base HP of 1 is avoided: the calculator gives such a species (Shedinja) 1 HP whatever its level.
    const base = Math.floor(x / 2) === 1 ? 0 : Math.floor(x / 2);
    baseStats[stat] = base;
    ivs[stat] = x - 2 * base;
  }
  return { baseStats: baseStats as unknown as CalcStats, ivs: ivs as unknown as CalcStats };
}

/** A move's category in the calculator's own data. Id or name. */
export type MoveCategory = 'Physical' | 'Special' | 'Status';

/** A move's category in the calculator's own data. Id or name. An unknown move throws AdapterError('calculator-exception'). */
export function moveCategory(move: string): MoveCategory {
  const found = entry(gen.moves, move);
  if (!found) throw unknown('move', move);
  return found.category as MoveCategory;
}

/** The maximum HP the calculator computes. A species it cannot build throws AdapterError('unsupported-species'). */
export function maxHpOf(pokemon: Pick<CalcPokemon, 'species' | 'level' | 'evs' | 'ivs'>): number {
  const species = resolveSpecies(pokemon.species);
  return new Pokemon(gen, species, {
    level: pokemon.level,
    nature: 'Serious',
    evs: { ...pokemon.evs },
    ivs: { ...pokemon.ivs },
  }).rawStats.hp;
}

function copiedStats(p: CalcPokemon): { maxHp: number; stats: CalcBattleStats } {
  const { maxHp, stats } = p;
  const values = [maxHp, stats?.atk, stats?.def, stats?.spa, stats?.spd, stats?.spe];
  if (maxHp === undefined || stats === undefined || !values.every((v) => Number.isInteger(v) && (v as number) >= 1)) {
    throw new AdapterError(
      'calculator-exception',
      `a ${p.statsGiven === true ? 'Pokémon described by its stats' : 'transformed'} ${p.species} needs its maximum HP and its five stats as positive integers, got ${JSON.stringify({ maxHp, stats })}`,
    );
  }
  return { maxHp, stats };
}

function buildPokemon(p: CalcPokemon, mode: CalcMode, species: string): Pokemon {
  const abilityId = toID(resolveAbility(p.ability));
  let abilityName = resolveAbility(p.ability);
  let boostedStat: BoostedStat | undefined;
  let abilityOn = true;
  if (!Number.isInteger(p.hp) || p.hp < 1) {
    throw new AdapterError('calculator-exception', `hp must be an integer of at least 1, got ${String(p.hp)}`);
  }
  if (!Number.isInteger(p.level) || p.level < 1 || p.level > 100) {
    throw new AdapterError('calculator-exception', `level must be an integer from 1 to 100, got ${String(p.level)}`);
  }
  if (mode === 'corrected') {
    if (ENTRY_BOOST.has(abilityId)) abilityName = 'Illuminate';
    const v = p.volatiles['protosynthesis'] ?? p.volatiles['quarkdrive'];
    boostedStat = resolveBestStat(v?.bestStat);
    abilityOn = Boolean(p.volatiles['flashfire'] ?? p.volatiles['slowstart'] ?? p.volatiles['unburden']);
  }
  // The simulator keeps a transformed Pokémon's own level and HP and gives it the other's stats.
  // A Pokémon described by its stats takes the same path, in both modes.
  const copied = p.statsGiven === true || (mode === 'corrected' && p.transformed === true) ? copiedStats(p) : undefined;
  const source = copied && statSource(p.level, copied.maxHp, copied.stats);
  const { atk, def, spa, spd, spe } = p.boosts;
  const built = new Pokemon(gen, species, {
    level: p.level,
    item: resolveItem(p.item),
    ability: abilityName,
    nature: source ? 'Serious' : resolveNature(p.nature),
    boostedStat,
    evs: source ? { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 } : { ...p.evs },
    ivs: source ? { ...source.ivs } : { ...p.ivs },
    ...(source && { overrides: { baseStats: { ...source.baseStats } } as never }),
    boosts: { atk, def, spa, spd, spe },
    status: resolveStatus(p.status) as never,
    curHP: p.hp,
    teraType: resolveTera(p.terastallized) as never,
    gender: resolveGender(p.gender) as never,
    abilityOn,
  });
  if (copied) {
    const got = built.rawStats;
    const want: CalcStats = { hp: copied.maxHp, ...copied.stats };
    const off = STAT_IDS.filter((stat) => got[stat] !== want[stat]);
    if (off.length > 0) {
      throw new AdapterError(
        'calculator-exception',
        `the calculator cannot be given the stats of the transformed ${species} at level ${p.level}: ` +
          off.map((stat) => `${stat} ${got[stat]} for ${want[stat]}`).join(', '),
      );
    }
  }
  if (built.originalCurHP !== p.hp) {
    throw new AdapterError(
      'calculator-exception',
      `the calculator's maximum HP for ${species} (${built.rawStats.hp}) is below the given HP (${p.hp})`,
    );
  }
  return built;
}

function spikesOf(conditions: CalcEffects): number {
  const spikes = conditions['spikes'];
  if (spikes === undefined) return 0;
  const layers = spikes.layers;
  if (typeof layers !== 'number' || !Number.isInteger(layers) || layers < 1 || layers > 3) {
    throw new AdapterError('calculator-exception', `spikes layers must be an integer from 1 to 3, got ${String(layers)}`);
  }
  return layers;
}

function sideOf(conditions: CalcEffects): Record<string, unknown> {
  return {
    isSR: Boolean(conditions['stealthrock']),
    spikes: spikesOf(conditions),
    isReflect: Boolean(conditions['reflect']),
    isLightScreen: Boolean(conditions['lightscreen']),
    isAuroraVeil: Boolean(conditions['auroraveil']),
    isTailwind: Boolean(conditions['tailwind']),
  };
}

function buildField(query: DamageQuery): Field {
  const { weather, terrain } = query.field;
  let weatherName: string | undefined;
  let terrainName: string | undefined;
  if (weather) {
    weatherName = Object.hasOwn(WEATHER, weather.id) ? WEATHER[weather.id] : undefined;
    if (weatherName === undefined) throw unknown('weather', weather.id);
  }
  if (terrain) {
    terrainName = Object.hasOwn(TERRAIN, terrain.id) ? TERRAIN[terrain.id] : undefined;
    if (terrainName === undefined) throw unknown('terrain', terrain.id);
  }
  return new Field({
    gameType: 'Singles',
    weather: weatherName as never,
    terrain: terrainName as never,
    attackerSide: sideOf(query.attacker.conditions),
    defenderSide: sideOf(query.defender.conditions),
  });
}

/** Turns the calculator's `damage` (a number, a flat roll set or one roll set per hit) into a DamageRolls. */
export function normaliseDamage(damage: number | number[] | number[][]): DamageRolls {
  const malformed = (why: string): AdapterError =>
    new AdapterError('calculator-exception', `the calculator returned malformed damage: ${why}`);
  const checkNumbers = (values: readonly unknown[]): number[] => {
    for (const v of values) {
      if (typeof v !== 'number' || !Number.isFinite(v)) throw malformed(`non-finite value ${String(v)}`);
    }
    return [...(values as number[])];
  };
  if (typeof damage === 'number') return { kind: 'single', rolls: checkNumbers([damage]) };
  if (!Array.isArray(damage)) throw malformed(`unexpected ${typeof damage}`);
  if (damage.length === 0) throw malformed('an empty array');
  if (Array.isArray(damage[0])) {
    const hits = (damage as unknown[]).map((hit) => {
      if (!Array.isArray(hit)) throw malformed('a multi-hit result with a non-array hit');
      if (hit.length === 0) throw malformed('a multi-hit result with an empty hit');
      return checkNumbers(hit);
    });
    return { kind: 'multi', hits };
  }
  return { kind: 'single', rolls: checkNumbers(damage) };
}

/**
 * The damage rolls of one move. Every failure is a thrown AdapterError: there is no null, default or
 * empty result for a calculator failure.
 */
export function damageRolls(query: DamageQuery): DamageRolls {
  const mode = query.mode ?? 'corrected';
  try {
    const attackerSpecies = resolveSpecies(query.attacker.active.species);
    const defenderSpecies = resolveSpecies(query.defender.active.species);
    const moveName = resolveMove(query.move);
    const attacker = buildPokemon(query.attacker.active, mode, attackerSpecies);
    const defender = buildPokemon(query.defender.active, mode, defenderSpecies);
    const move = new Move(gen, moveName, { isCrit: query.critical === true });
    const result = calculate(gen, attacker, defender, move, buildField(query));
    return normaliseDamage(result.damage);
  } catch (error) {
    if (error instanceof AdapterError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new AdapterError('calculator-exception', `the calculator threw: ${message}`, { cause: error });
  }
}
