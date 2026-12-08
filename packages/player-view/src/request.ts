import type { ActiveRequest, OwnMove, OwnPokemon, OwnRequest, RequestKind } from './types.js';

type Json = Record<string, unknown>;

function fail(path: string, what: string): never {
  throw new Error(`readRequest: ${path} ${what}`);
}

function object(value: unknown, path: string): Json {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(path, 'is missing or not an object');
  return value as Json;
}

function array(value: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(value)) fail(path, 'is missing or not an array');
  return value as readonly unknown[];
}

function string(value: unknown, path: string): string {
  if (typeof value !== 'string') fail(path, 'is missing or not a string');
  return value as string;
}

function number(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(path, 'is missing or not a number');
  return value as number;
}

function boolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') fail(path, 'is missing or not a boolean');
  return value as boolean;
}

/**
 * The simulator sends trapped, maybeTrapped, maybeDisabled and a move's disabled only when they are
 * true, so an absent one is read as false: that is reading the flag, not defaulting missing data.
 */
function flag(value: unknown, path: string): boolean {
  return value === undefined ? false : boolean(value, path);
}

function details(text: string, path: string): { species: string; level: number; gender: string } {
  const parts = text.split(', ');
  const species = parts[0];
  if (species === undefined || species === '') fail(path, 'names no species');
  // The protocol omits the level token at level 100 and the gender token for a Pokémon without one.
  let level = 100;
  let gender = '';
  for (const part of parts.slice(1)) {
    const l = /^L(\d+)$/.exec(part);
    if (l) level = Number(l[1]);
    else if (part === 'M' || part === 'F') gender = part;
  }
  return { species: species as string, level, gender };
}

function condition(text: string, path: string): { hp: number; maxHp: number | null; fainted: boolean; status: string } {
  if (/^0 fnt$/.test(text)) return { hp: 0, maxHp: null, fainted: true, status: '' };
  const m = /^(\d+)\/(\d+)(?: (\S+))?$/.exec(text);
  if (!m) fail(path, `is not a condition: ${text}`);
  const [, hp, maxHp, status] = m as unknown as [string, string, string, string | undefined];
  return { hp: Number(hp), maxHp: Number(maxHp), fainted: false, status: status ?? '' };
}

function activeRequest(value: unknown): ActiveRequest {
  const active = array(value, 'active');
  if (active.length !== 1) fail('active', `has ${active.length} entries; only singles (one active Pokémon) is read`);
  const first = object(active[0], 'active[0]');
  const moves = array(first.moves, 'active[0].moves').map((raw, i) => {
    const path = `active[0].moves[${i}]`;
    const move = object(raw, path);
    // A locked move lists no PP.
    return {
      id: string(move.id, `${path}.id`),
      pp: move.pp === undefined ? null : number(move.pp, `${path}.pp`),
      maxPp: move.maxpp === undefined ? null : number(move.maxpp, `${path}.maxpp`),
      disabled: flag(move.disabled, `${path}.disabled`),
    };
  });
  const tera = first.canTerastallize;
  return {
    moves,
    trapped: flag(first.trapped, 'active[0].trapped'),
    maybeTrapped: flag(first.maybeTrapped, 'active[0].maybeTrapped'),
    maybeDisabled: flag(first.maybeDisabled, 'active[0].maybeDisabled'),
    canTerastallize: tera === undefined ? null : string(tera, 'active[0].canTerastallize'),
  };
}

/**
 * Reads a side's own request. It reads generation 9 requests only: earlier generations omit `teraType` and
 * `terastallized`, and it throws for them. Text that is not a request, or lacks a field named here, throws an
 * Error that names it.
 */
export function readRequest(requestText: string): OwnRequest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(requestText);
  } catch (e) {
    throw new Error('readRequest: the text is not JSON', { cause: e });
  }
  const root = object(parsed, 'request');
  const side = object(root.side, 'side');
  const sideId = string(side.id, 'side.id');
  if (sideId !== 'p1' && sideId !== 'p2') fail('side.id', `is not p1 or p2: ${sideId}`);
  const kind: RequestKind = root.teamPreview === true
    ? 'preview'
    : root.forceSwitch !== undefined
      ? 'switch'
      : root.wait === true
        ? 'wait'
        : 'move';
  const own = kind === 'move' ? activeRequest(root.active) : null;
  const pokemon = array(side.pokemon, 'side.pokemon');
  const team = pokemon.map((raw, i): OwnPokemon => {
    const path = `side.pokemon[${i}]`;
    const p = object(raw, path);
    const ident = string(p.ident, `${path}.ident`);
    const colon = ident.indexOf(': ');
    if (colon < 0) fail(`${path}.ident`, `has no side prefix: ${ident}`);
    if (ident.slice(0, 2) !== sideId) fail(`${path}.ident`, `is not on side ${sideId}: ${ident}`);
    const d = details(string(p.details, `${path}.details`), `${path}.details`);
    const c = condition(string(p.condition, `${path}.condition`), `${path}.condition`);
    const stats = object(p.stats, `${path}.stats`);
    const active = boolean(p.active, `${path}.active`);
    const moves: OwnMove[] = array(p.moves, `${path}.moves`).map((id, j) => {
      const moveId = string(id, `${path}.moves[${j}]`);
      const listed = active ? own?.moves.find((m) => m.id === moveId) : undefined;
      return { id: moveId, pp: listed?.pp ?? null, maxPp: listed?.maxPp ?? null };
    });
    // Generation 9 requests send both, with an empty string where there is none. Earlier generations omit them, so
    // this reads gen 9 requests only and throws for an earlier one (or a truncated request).
    const teraType = string(p.teraType, `${path}.teraType`);
    const terastallized = string(p.terastallized, `${path}.terastallized`);
    return {
      name: ident.slice(colon + 2),
      species: d.species,
      level: d.level,
      gender: d.gender,
      hp: c.hp,
      maxHp: c.maxHp,
      fainted: c.fainted,
      status: c.status,
      stats: {
        atk: number(stats.atk, `${path}.stats.atk`),
        def: number(stats.def, `${path}.stats.def`),
        spa: number(stats.spa, `${path}.stats.spa`),
        spd: number(stats.spd, `${path}.stats.spd`),
        spe: number(stats.spe, `${path}.stats.spe`),
      },
      moves,
      item: string(p.item, `${path}.item`),
      ability: string(p.ability, `${path}.ability`),
      teraType: teraType === '' ? null : teraType,
      terastallized: terastallized === '' ? null : terastallized,
      active,
    };
  });
  return { kind, side: sideId, team, activeRequest: own };
}
