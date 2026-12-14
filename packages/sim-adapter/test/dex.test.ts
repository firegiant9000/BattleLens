import { describe, expect, it } from 'vitest';
import { SimulatorError, toFormatId, toSeed } from '@battlelens/core';
import { fieldableSpecies, moveInfo, speciesInfo } from '../src/dex.js';
import { generateTeam, requireTeam } from '../src/teams.js';

const RANDOM = toFormatId('gen9randombattle');
const OU = toFormatId('gen9ou');

describe('moveInfo', () => {
  it('reads a physical move by id or by name', () => {
    const expected = { id: 'earthquake', name: 'Earthquake', category: 'Physical', multiHit: false, maxPp: 16 };
    expect(moveInfo(RANDOM, 'earthquake')).toEqual(expected);
    expect(moveInfo(RANDOM, 'Earthquake')).toEqual(expected);
  });

  it('gives the maximum PP with PP Ups, or the base PP of a move that takes none', () => {
    expect(moveInfo(RANDOM, 'hydropump').maxPp).toBe(8);
    expect(moveInfo(RANDOM, 'tackle').maxPp).toBe(56);
    expect(moveInfo(RANDOM, 'sketch').maxPp).toBe(1);
  });

  it('reads a status move and a special move', () => {
    expect(moveInfo(RANDOM, 'toxic').category).toBe('Status');
    expect(moveInfo(RANDOM, 'flamethrower').category).toBe('Special');
  });

  it('marks a move whose multihit is a range or a number', () => {
    expect(moveInfo(RANDOM, 'bulletseed').multiHit).toBe(true);
    expect(moveInfo(RANDOM, 'doublekick').multiHit).toBe(true);
  });

  it('rejects an unknown move and an unknown format', () => {
    expect(() => moveInfo(RANDOM, 'notamove')).toThrow(SimulatorError);
    expect(() => moveInfo(toFormatId('gen9nosuchformat'), 'earthquake')).toThrow(SimulatorError);
  });
});

describe('speciesInfo', () => {
  it('reads a cosmetic forme as the species it copies', () => {
    const east = speciesInfo(RANDOM, 'Gastrodon-East');
    const base = speciesInfo(RANDOM, 'Gastrodon');
    expect(east.name).toBe('Gastrodon-East');
    expect(east.cosmeticOf).toBe('Gastrodon');
    expect(base.cosmeticOf).toBeNull();
    expect(east.baseStats).toEqual(base.baseStats);
    expect(east.types).toEqual(base.types);
    expect(east.abilities).toEqual(base.abilities);
  });

  it('rejects an unknown name', () => {
    expect(() => speciesInfo(RANDOM, 'Notamon')).toThrow(SimulatorError);
  });
});

describe('fieldableSpecies', () => {
  const all = fieldableSpecies(RANDOM);

  it('is sorted, unique and large, with the cosmetic formes', () => {
    const names = all.map((s) => s.name);
    expect(names.length).toBeGreaterThan(400);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual([...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(names).toContain('Gastrodon');
    expect(names).toContain('Gastrodon-East');
  });

  it('agrees with speciesInfo for every entry', () => {
    for (const entry of all) expect(entry).toEqual(speciesInfo(RANDOM, entry.name));
  });

  it('matches the simulator data file for pinned species', () => {
    expect(speciesInfo(RANDOM, 'Garchomp')).toEqual({
      name: 'Garchomp',
      baseSpecies: 'Garchomp',
      cosmeticOf: null,
      baseStats: { hp: 108, atk: 130, def: 95, spa: 80, spd: 85, spe: 102 },
      types: ['Dragon', 'Ground'],
      abilities: ['Sand Veil', 'Rough Skin'],
    });
    expect(all.find((s) => s.name === 'Garchomp')).toEqual(speciesInfo(RANDOM, 'Garchomp'));
  });

  it('lists the set-data names and the names the generator writes, and no other', () => {
    const names = all.map((s) => s.name);
    for (const name of ['Zacian', 'Zacian-Crowned', 'Pikachu-World', 'Basculin-Blue-Striped', 'Magearna-Original', 'Maushold-Four']) {
      expect(names).toContain(name);
    }
    // Only keldeoresolute is in the set data and gen 9 never writes the base name.
    expect(names).toContain('Keldeo-Resolute');
    expect(names).not.toContain('Keldeo');
  });

  it('covers every species name on 300 generated teams', { timeout: 60_000 }, () => {
    const names = new Set(all.map((s) => s.name));
    const missing = new Set<string>();
    for (let n = 1; n <= 300; n++) {
      for (const set of requireTeam(generateTeam(RANDOM, toSeed([n, 2, 3, 4])))) {
        if (!names.has(set.species)) missing.add(set.species);
      }
    }
    expect([...missing]).toEqual([]);
  });

  it('rejects a format without a team generator', () => {
    expect(() => fieldableSpecies(OU)).toThrow(SimulatorError);
  });

  it('rejects a doubles format and a format with a different generator', () => {
    expect(() => fieldableSpecies(toFormatId('gen9randomdoublesbattle'))).toThrow(SimulatorError);
    expect(() => fieldableSpecies(toFormatId('gen9hackmonscup'))).toThrow(SimulatorError);
  });

  // Both are singles formats with `team: 'random'`. Gen 1 takes its sets from a data file and would be
  // answered with Gen 2's species; Random Roulette draws the generation when the battle starts.
  it.each(['gen1randombattle', 'gen9randomroulette', 'gen8randombattle'])(
    'rejects %s, whose generator the list was not checked against',
    (id) => {
      expect(() => fieldableSpecies(toFormatId(id))).toThrow(/checked against the team generator of gen9randombattle only/);
    },
  );
});
