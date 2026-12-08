import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseSetTable, setKey } from '@battlelens/beliefs';
import type { PokemonSet } from '@battlelens/beliefs';
import { toFormatId } from '@battlelens/core';
import { create, fieldableSpecies, generateTeam, truthOf } from '@battlelens/sim-adapter';
import { currentTier, seed4, tierSize } from '@battlelens/testkit';
import { SUITE_TABLE, buildSetTable, installedSimulator, loadSetTable } from '../suites/sets/build.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FORMAT = toFormatId('gen9randombattle');
const simulator = installedSimulator(repoRoot);
const committed = loadSetTable(repoRoot);

/** Species the generator can never write on a set, with the reason. Filled only on the owner's word. */
const NEVER_ON_A_SET: Readonly<Record<string, string>> = {};

const n = tierSize({ smoke: 300, full: 5_000 });

describe('the set table', () => {
  it('built twice from the same seeds it is identical, and its hash matches its content', { timeout: 120_000 }, () => {
    const options = { format: FORMAT, teams: n, firstSeed: SUITE_TABLE.firstSeed, simulator };
    const table = buildSetTable(options);
    expect(buildSetTable(options)).toEqual(table);
    expect(() => parseSetTable(JSON.parse(JSON.stringify(table)))).not.toThrow();
  });

  it("a slice generated again gives the table's counts", { timeout: 120_000 }, () => {
    const mine = new Map<string, Map<string, number>>();
    for (let i = 0; i < n; i++) {
      const team = generateTeam(FORMAT, seed4(SUITE_TABLE.firstSeed + i));
      const battle = create({ format: FORMAT, seed: seed4(SUITE_TABLE.firstSeed + i), teams: { p1: team, p2: team } });
      for (const pokemon of truthOf(battle).sides.p1.team) {
        const set: PokemonSet = { ...pokemon.created, moves: [...pokemon.created.moves].sort() };
        const bySet = mine.get(pokemon.species) ?? new Map<string, number>();
        bySet.set(setKey(set), (bySet.get(setKey(set)) ?? 0) + 1);
        mine.set(pokemon.species, bySet);
      }
    }
    const table = buildSetTable({ format: FORMAT, teams: n, firstSeed: SUITE_TABLE.firstSeed, simulator });
    let total = 0;
    expect(Object.keys(table.species).sort()).toEqual([...mine.keys()].sort());
    for (const [name, sets] of Object.entries(table.species)) {
      const bySet = mine.get(name)!;
      expect(sets.length).toBe(bySet.size);
      for (const s of sets) {
        expect(s.count).toBe(bySet.get(setKey(s)));
        total += s.count;
      }
    }
    expect(total).toBe(6 * n);
  });

  it('the committed table parses, and is the table of SUITE_TABLE', { timeout: 120_000 }, () => {
    expect(committed.format).toBe(FORMAT);
    expect(committed.teams).toBe(200_000);
    expect(committed.firstSeed).toBe(10_000_000);
    expect(committed.simulator).toBe(simulator);
    const slice = buildSetTable({ format: FORMAT, teams: n, firstSeed: SUITE_TABLE.firstSeed, simulator });
    for (const [name, sets] of Object.entries(slice.species)) {
      const all = new Map((committed.species[name] ?? []).map((s) => [setKey(s), s.count]));
      for (const s of sets) expect(all.get(setKey(s)) ?? 0).toBeGreaterThanOrEqual(s.count);
    }
  });

  // 15 minutes, below the nightly job's 30-minute limit, so a slow rebuild fails here as a named test instead of the job being cancelled.
  it.runIf(currentTier() === 'full')('the committed table is rebuilt exactly from its seeds', { timeout: 900_000 }, () => {
    expect(buildSetTable({ ...SUITE_TABLE, format: FORMAT, simulator }).id).toBe(committed.id);
  });

  it('every species fieldableSpecies lists is in the committed table, or is named here with its reason', () => {
    const missing = fieldableSpecies(FORMAT)
      .map((s) => s.name)
      .filter((name) => !(name in committed.species));
    expect(missing).toEqual(Object.keys(NEVER_ON_A_SET));
  });
});
