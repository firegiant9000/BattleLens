import { createHash } from 'node:crypto';
import { toFormatId } from '@battlelens/core';
import type { FormatId } from '@battlelens/core';

export interface Spread {
  readonly hp: number;
  readonly atk: number;
  readonly def: number;
  readonly spa: number;
  readonly spd: number;
  readonly spe: number;
}

/** What one Pokémon was built with. `moves` are ids, sorted. The same shape as sim-adapter's CreatedSet. */
export interface PokemonSet {
  readonly moves: readonly string[];
  readonly item: string;
  readonly ability: string;
  readonly teraType: string | null;
  readonly level: number;
  readonly evs: Spread;
  readonly ivs: Spread;
  readonly nature: string;
}

export interface TableSet extends PokemonSet {
  readonly count: number;
}

export interface SetTableContent {
  readonly format: FormatId;
  /** The pokemon-showdown version the sample was generated with. */
  readonly simulator: string;
  /** N. */
  readonly teams: number;
  /** Team i was generated from seed4(firstSeed + i). */
  readonly firstSeed: number;
  /** By the species name a Pokémon has when its battle starts. Sets sorted by count, largest first, then by setKey. */
  readonly species: Readonly<Record<string, readonly TableSet[]>>;
}

export interface SetTable extends SetTableContent {
  readonly id: string;
  readonly hash: string;
}

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** JSON with the keys of every object sorted; arrays keep their order. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const parts = Object.keys(record)
      .sort(byCodeUnit)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
    return `{${parts.join(',')}}`;
  }
  return JSON.stringify(value);
}

const SPREAD_KEYS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const;

const spreadOf = (s: Spread): Spread => ({ hp: s.hp, atk: s.atk, def: s.def, spa: s.spa, spd: s.spd, spe: s.spe });

/** One text per distinct set: every field, with the moves sorted. */
export function setKey(set: PokemonSet): string {
  return canonicalJson({
    moves: [...set.moves].sort(byCodeUnit),
    item: set.item,
    ability: set.ability,
    teraType: set.teraType,
    level: set.level,
    evs: spreadOf(set.evs),
    ivs: spreadOf(set.ivs),
    nature: set.nature,
  });
}

/** SHA-256, in hexadecimal, of the content written with sorted keys. */
export function setTableHash(content: SetTableContent): string {
  const text = canonicalJson({
    format: content.format,
    simulator: content.simulator,
    teams: content.teams,
    firstSeed: content.firstSeed,
    species: content.species,
  });
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

const idOf = (format: string, hash: string): string => `sets-${format}-${hash.slice(0, 16)}`;

/** Adds `hash` and `id` (`sets-<format>-<first 16 characters of the hash>`). */
export function makeSetTable(content: SetTableContent): SetTable {
  const hash = setTableHash(content);
  return { ...content, id: idOf(content.format, hash), hash };
}

function fail(where: string, what: string): never {
  throw new TypeError(`set table: ${where}: ${what}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function onlyKeys(value: Record<string, unknown>, allowed: readonly string[], where: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail(where, `unexpected key ${JSON.stringify(key)}`);
  }
}

function str(value: unknown, where: string): string {
  if (typeof value !== 'string') fail(where, 'not a string');
  return value;
}

function nonEmpty(value: unknown, where: string): string {
  const text = str(value, where);
  if (text === '') fail(where, 'empty');
  return text;
}

function int(value: unknown, where: string, min: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) fail(where, 'not an integer');
  if (value < min) fail(where, `below ${min}`);
  return value;
}

function parseSpread(value: unknown, where: string): Spread {
  if (!isRecord(value)) fail(where, 'not an object');
  onlyKeys(value, SPREAD_KEYS, where);
  return {
    hp: int(value.hp, `${where}.hp`, 0),
    atk: int(value.atk, `${where}.atk`, 0),
    def: int(value.def, `${where}.def`, 0),
    spa: int(value.spa, `${where}.spa`, 0),
    spd: int(value.spd, `${where}.spd`, 0),
    spe: int(value.spe, `${where}.spe`, 0),
  };
}

const SET_KEYS = ['moves', 'item', 'ability', 'teraType', 'level', 'evs', 'ivs', 'nature', 'count'] as const;

function parseTableSet(value: unknown, where: string): TableSet {
  if (!isRecord(value)) fail(where, 'not an object');
  onlyKeys(value, SET_KEYS, where);
  const { moves } = value;
  if (!Array.isArray(moves)) fail(`${where}.moves`, 'not an array');
  const count = int(value.count, `${where}.count`, 1);
  const teraType = value.teraType;
  if (teraType !== null && typeof teraType !== 'string') fail(`${where}.teraType`, 'neither a string nor null');
  const parsedMoves = moves.map((move, i) => nonEmpty(move, `${where}.moves[${i}]`));
  for (let i = 1; i < parsedMoves.length; i++) {
    if (!(parsedMoves[i - 1]! < parsedMoves[i]!)) fail(`${where}.moves`, 'not sorted, or a move twice');
  }
  return {
    moves: parsedMoves,
    item: str(value.item, `${where}.item`),
    ability: nonEmpty(value.ability, `${where}.ability`),
    teraType,
    level: int(value.level, `${where}.level`, 1),
    evs: parseSpread(value.evs, `${where}.evs`),
    ivs: parseSpread(value.ivs, `${where}.ivs`),
    nature: str(value.nature, `${where}.nature`),
    count,
  };
}

const TABLE_KEYS = ['format', 'simulator', 'teams', 'firstSeed', 'species', 'id', 'hash'] as const;

/** Checks a value read from JSON. A malformed table, a hash that is not its content's, or an id that is not its hash's is a TypeError. */
export function parseSetTable(value: unknown): SetTable {
  if (!isRecord(value)) fail('table', 'not an object');
  onlyKeys(value, TABLE_KEYS, 'table');
  const format = toFormatId(str(value.format, 'format'));
  const simulator = nonEmpty(value.simulator, 'simulator');
  const teams = int(value.teams, 'teams', 1);
  const firstSeed = int(value.firstSeed, 'firstSeed', 0);
  const rawSpecies = value.species;
  if (!isRecord(rawSpecies)) fail('species', 'not an object');
  const species: Record<string, readonly TableSet[]> = {};
  let total = 0;
  for (const name of Object.keys(rawSpecies)) {
    const where = `species[${JSON.stringify(name)}]`;
    if (name === '') fail('species', 'empty species name');
    const sets = rawSpecies[name];
    if (!Array.isArray(sets)) fail(where, 'not an array');
    if (sets.length === 0) fail(where, 'no sets');
    const parsed = sets.map((s, i) => parseTableSet(s, `${where}[${i}]`));
    const keys = parsed.map(setKey);
    const seen = new Set<string>();
    for (const key of keys) {
      if (seen.has(key)) fail(where, 'the same set twice');
      seen.add(key);
    }
    for (let i = 1; i < parsed.length; i++) {
      const prev = parsed[i - 1]!;
      const cur = parsed[i]!;
      if (prev.count < cur.count || (prev.count === cur.count && !(keys[i - 1]! < keys[i]!))) {
        fail(where, `sets not sorted by count descending, then setKey (at ${i})`);
      }
    }
    for (const s of parsed) total += s.count;
    // defineProperty, so a key such as "__proto__" becomes an own key instead of being dropped.
    Object.defineProperty(species, name, { value: parsed, enumerable: true, writable: true, configurable: true });
  }
  if (total > 6 * teams) fail('species', `counts add up to ${total}, more than 6 * teams`);
  const hash = str(value.hash, 'hash');
  const id = str(value.id, 'id');
  const content: SetTableContent = { format, simulator, teams, firstSeed, species };
  if (hash !== setTableHash(content)) fail('hash', 'is not the hash of the content');
  if (id !== idOf(format, hash)) fail('id', 'is not the id of the hash');
  return { ...content, id, hash };
}

