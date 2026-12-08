import { toFormatId } from '@battlelens/core';
import { describe, expect, it } from 'vitest';
import { makeSetTable, parseSetTable, setKey, setTableHash } from '../src/index.js';
import type { PokemonSet, SetTable, SetTableContent, Spread, TableSet } from '../src/index.js';

const spread = (n: number): Spread => ({ hp: n, atk: n, def: n, spa: n, spd: n, spe: n });

const set = (over: Partial<PokemonSet> = {}): PokemonSet => ({
  moves: ['earthquake', 'stealthrock'],
  item: 'leftovers',
  ability: 'sturdy',
  teraType: 'ground',
  level: 80,
  evs: spread(84),
  ivs: spread(31),
  nature: '',
  ...over,
});

const tableSet = (count: number, over: Partial<PokemonSet> = {}): TableSet => ({ ...set(over), count });

const content = (): SetTableContent => ({
  format: toFormatId('gen9randombattle'),
  simulator: '0.10.0',
  teams: 100,
  firstSeed: 7,
  species: {
    Garchomp: [tableSet(60), tableSet(40, { item: 'lifeorb' })],
    Pikachu: [tableSet(100, { moves: ['surf', 'thunderbolt'], teraType: null })],
  },
});

describe('the set table', () => {
  it('the hash does not depend on the order of keys, and changes with a count', () => {
    const a = content();
    const reordered: SetTableContent = {
      species: {
        Pikachu: [{ count: 100, nature: '', ivs: { spe: 31, spd: 31, spa: 31, def: 31, atk: 31, hp: 31 }, evs: spread(84), level: 80, teraType: null, ability: 'sturdy', item: 'leftovers', moves: ['surf', 'thunderbolt'] }],
        Garchomp: a.species.Garchomp!,
      },
      firstSeed: 7,
      teams: 100,
      simulator: '0.10.0',
      format: a.format,
    };
    expect(setTableHash(reordered)).toBe(setTableHash(a));
    expect(setTableHash(a)).toMatch(/^[0-9a-f]{64}$/);
    const changed: SetTableContent = { ...a, species: { ...a.species, Garchomp: [tableSet(61), tableSet(40, { item: 'lifeorb' })] } };
    expect(setTableHash(changed)).not.toBe(setTableHash(a));
  });

  const table = makeSetTable(content());

  it('makeSetTable names the table by its hash', () => {
    expect(table.id).toBe(`sets-gen9randombattle-${table.hash.slice(0, 16)}`);
    expect(table.hash).toBe(setTableHash(content()));
  });

  it('a table survives JSON and parses', () => {
    expect(parseSetTable(JSON.parse(JSON.stringify(table)))).toEqual(table);
  });

  const broken: Record<string, (t: SetTable) => unknown> = {
    'a changed count': (t) => ({ ...t, species: { ...t.species, Garchomp: [{ ...t.species.Garchomp![0]!, count: 59 }, t.species.Garchomp![1]!] } }),
    'a changed id': (t) => ({ ...t, id: `sets-gen9randombattle-${'0'.repeat(16)}` }),
    'a missing species map': (t) => ({ ...t, species: undefined }),
    'a set without moves': (t) => {
      const { moves: _moves, ...rest } = t.species.Pikachu![0]!;
      return { ...t, species: { ...t.species, Pikachu: [rest] } };
    },
    'a count of zero': (t) => ({ ...t, species: { ...t.species, Pikachu: [{ ...t.species.Pikachu![0]!, count: 0 }] } }),
    'a fractional count': (t) => ({ ...t, species: { ...t.species, Pikachu: [{ ...t.species.Pikachu![0]!, count: 1.5 }] } }),
    'a move that is not a string': (t) => ({ ...t, species: { ...t.species, Pikachu: [{ ...t.species.Pikachu![0]!, moves: ['surf', 3] }] } }),
    'a spread missing a stat': (t) => ({ ...t, species: { ...t.species, Pikachu: [{ ...t.species.Pikachu![0]!, evs: { hp: 1 } }] } }),
    'a tera type of the wrong type': (t) => ({ ...t, species: { ...t.species, Pikachu: [{ ...t.species.Pikachu![0]!, teraType: 5 }] } }),
    'a missing hash': (t) => ({ ...t, hash: undefined }),
    'a species that is not a list': (t) => ({ ...t, species: { ...t.species, Pikachu: 'x' } }),
    'a value that is not an object': () => 'table',
    'a teams count that is a string': (t) => ({ ...t, teams: '100' }),
  };
  it.each(Object.keys(broken))('refuses %s', (name) => {
    expect(() => parseSetTable(broken[name]!(table))).toThrow(TypeError);
  });

  const refusedContent = (name: string, c: SetTableContent): void => {
    it(`refuses a table that has ${name}`, () => {
      expect(() => parseSetTable(JSON.parse(JSON.stringify(makeSetTable(c))))).toThrow(TypeError);
    });
  };
  const base = content();
  refusedContent('a set whose moves are not sorted', { ...base, species: { Pikachu: [tableSet(100, { moves: ['thunderbolt', 'surf'] })] } });
  refusedContent('a move twice', { ...base, species: { Pikachu: [tableSet(100, { moves: ['surf', 'surf'] })] } });
  refusedContent('sets with a smaller count first', { ...base, species: { Garchomp: [tableSet(40, { item: 'lifeorb' }), tableSet(60)] } });
  refusedContent('equal counts out of setKey order', {
    ...base,
    species: { Garchomp: [tableSet(50, { item: 'lifeorb' }), tableSet(50, { item: 'leftovers' })].sort((a, b) => (setKey(a) < setKey(b) ? 1 : -1)) },
  });
  refusedContent('the same set twice', { ...base, species: { Garchomp: [tableSet(30), tableSet(30)] } });
  refusedContent('the same set twice, not next to each other', {
    ...base,
    species: {
      Garchomp: [...[tableSet(5), tableSet(5, { item: 'lifeorb' })].sort((a, b) => (setKey(a) < setKey(b) ? -1 : 1)), tableSet(3)],
    },
  });
  refusedContent('a species with no sets', { ...base, species: { Pikachu: [] } });
  refusedContent('no teams', { ...base, teams: 0 });
  refusedContent('a negative first seed', { ...base, firstSeed: -1 });
  refusedContent('more Pokémon than six per team', { ...base, teams: 10, species: { Pikachu: [tableSet(61)] } });
  refusedContent('an empty ability', { ...base, species: { Pikachu: [tableSet(5, { ability: '' })] } });
  refusedContent('an empty move id', { ...base, species: { Pikachu: [tableSet(5, { moves: ['', 'surf'] })] } });
  refusedContent('an empty species name', { ...base, species: { '': [tableSet(5)] } });
  refusedContent('an empty simulator', { ...base, simulator: '' });
  refusedContent('a level of zero', { ...base, species: { Pikachu: [tableSet(5, { level: 0 })] } });
  refusedContent('a negative stat', { ...base, species: { Pikachu: [tableSet(5, { evs: { ...spread(0), hp: -1 } })] } });

  it('refuses unknown keys on the table and on a set', () => {
    expect(() => parseSetTable({ ...table, extra: 1 })).toThrow(TypeError);
    const s = table.species.Pikachu![0]!;
    expect(() => parseSetTable({ ...table, species: { ...table.species, Pikachu: [{ ...s, extra: 1 }] } })).toThrow(TypeError);
  });

  it('refuses a tampered hash with the content unchanged, and one whose id matches the tampered hash', () => {
    const hash = `${table.hash.slice(0, 63)}${table.hash.endsWith('0') ? '1' : '0'}`;
    expect(() => parseSetTable({ ...table, hash })).toThrow(TypeError);
    expect(() => parseSetTable({ ...table, hash, id: `sets-gen9randombattle-${hash.slice(0, 16)}` })).toThrow(TypeError);
  });

  it('keeps a species named __proto__ as an own key, so it is hashed and refused when it is bad', () => {
    const c: SetTableContent = { ...content(), species: {} };
    Object.defineProperty(c.species, '__proto__', { value: [tableSet(5)], enumerable: true, configurable: true, writable: true });
    const t = makeSetTable(c);
    expect(setTableHash(c)).not.toBe(setTableHash({ ...c, species: {} }));
    const parsed = parseSetTable(JSON.parse(JSON.stringify(t)));
    expect(Object.keys(parsed.species)).toEqual(['__proto__']);
    expect(parsed.hash).toBe(t.hash);
  });

  it('setKey does not depend on the order of the moves and tells two items apart', () => {
    expect(setKey(set({ moves: ['stealthrock', 'earthquake'] }))).toBe(setKey(set()));
    expect(setKey(set({ item: 'lifeorb' }))).not.toBe(setKey(set()));
    expect(setKey(set({ teraType: null }))).not.toBe(setKey(set({ teraType: 'null' })));
    expect(setKey(set({ evs: { ...spread(84), spe: 0 } }))).not.toBe(setKey(set()));
  });
});
