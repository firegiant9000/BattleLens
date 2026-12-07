// The set table: the possible sets of each species, sampled from the simulator's own team generator.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSetTable, parseSetTable, setKey } from '@battlelens/beliefs';
import type { PokemonSet, SetTable, TableSet } from '@battlelens/beliefs';
import { buildResultManifest } from '@battlelens/core';
import type { FormatId } from '@battlelens/core';
import { create, generateTeam, truthOf } from '@battlelens/sim-adapter';
import { seed4 } from '@battlelens/testkit';
import { SET_TABLE_SEED_BASE } from '../shared/seeds.js';

export const SUITE_TABLE = { teams: 200_000, firstSeed: SET_TABLE_SEED_BASE, path: 'fixtures/sets/gen9randombattle.json' } as const;

export interface BuildSetTableOptions {
  readonly format: FormatId;
  readonly teams: number;
  readonly firstSeed: number;
  readonly simulator: string;
}

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The installed pokemon-showdown version, read as the result manifests read it. */
export function installedSimulator(repoRoot: string): string {
  const version = buildResultManifest({ repoRoot, command: [], seeds: {}, packages: ['pokemon-showdown'] }).packages['pokemon-showdown'];
  if (version === undefined) throw new Error('the manifest has no pokemon-showdown version');
  return version;
}

/**
 * Team i is generateTeam(format, seed4(firstSeed + i)), played on both sides of a battle only so that the
 * simulator builds its Pokémon; each of the p1 Pokémon adds one count to its species (as shown when the
 * battle starts) for the set it was created with.
 */
export function buildSetTable(options: BuildSetTableOptions): SetTable {
  const { format, teams, firstSeed, simulator } = options;
  const counts = new Map<string, Map<string, { set: PokemonSet; count: number }>>();
  for (let i = 0; i < teams; i++) {
    const team = generateTeam(format, seed4(firstSeed + i));
    const battle = create({ format, seed: seed4(firstSeed + i), teams: { p1: team, p2: team } });
    for (const pokemon of truthOf(battle).sides.p1.team) {
      const created = pokemon.created;
      const set: PokemonSet = {
        moves: [...created.moves].sort(byCodeUnit),
        item: created.item,
        ability: created.ability,
        teraType: created.teraType,
        level: created.level,
        evs: created.evs,
        ivs: created.ivs,
        nature: created.nature,
      };
      const key = setKey(set);
      let bySet = counts.get(pokemon.species);
      if (bySet === undefined) {
        bySet = new Map();
        counts.set(pokemon.species, bySet);
      }
      const entry = bySet.get(key);
      if (entry === undefined) bySet.set(key, { set, count: 1 });
      else entry.count++;
    }
  }
  const species: Record<string, readonly TableSet[]> = {};
  for (const name of [...counts.keys()].sort(byCodeUnit)) {
    const sets = [...counts.get(name)!.entries()]
      .sort(([ka, a], [kb, b]) => b.count - a.count || byCodeUnit(ka, kb))
      .map(([, { set, count }]): TableSet => ({ ...set, count }));
    Object.defineProperty(species, name, { value: sets, enumerable: true, writable: true, configurable: true });
  }
  return makeSetTable({ format, simulator, teams, firstSeed, species });
}

/** Reads and parses a table file. The path is relative to the repository root. */
export function loadSetTable(repoRoot: string, path: string = SUITE_TABLE.path): SetTable {
  return parseSetTable(JSON.parse(readFileSync(join(repoRoot, path), 'utf8')));
}

/** The table as text: one species per line. */
export function formatSetTable(table: SetTable): string {
  const head = ['format', 'simulator', 'teams', 'firstSeed', 'id', 'hash']
    .map((k) => `${JSON.stringify(k)}:${JSON.stringify((table as unknown as Record<string, unknown>)[k])}`)
    .join(',');
  const lines = Object.keys(table.species).map((name) => `${JSON.stringify(name)}:${JSON.stringify(table.species[name])}`);
  return `{${head},"species":{\n${lines.join(',\n')}\n}}\n`;
}
