import { mulberry32, toFormatId } from '@battlelens/core';
import type { PlayerView } from '@battlelens/player-view';
import { describe, expect, it } from 'vitest';
import { beliefsOf, drawUnseen, makeSetTable, sampleSets, unseenOf } from '../src/index.js';
import type { PokemonSet, SetTable, Spread, TableSet } from '../src/index.js';

const spread = (n: number): Spread => ({ hp: n, atk: n, def: n, spa: n, spd: n, spe: n });

const tableSet = (count: number, over: Partial<PokemonSet>): TableSet => ({
  moves: ['earthquake', 'swordsdance'],
  item: 'leftovers',
  ability: 'sandveil',
  teraType: 'Ground',
  level: 80,
  evs: spread(84),
  ivs: spread(31),
  nature: '',
  ...over,
  count,
});

const TABLE: SetTable = makeSetTable({
  format: toFormatId('gen9randombattle'),
  simulator: 'test',
  teams: 1000,
  firstSeed: 0,
  species: {
    Garchomp: [tableSet(50, { item: 'lifeorb' }), tableSet(30, { item: 'leftovers' })],
    Pikachu: [tableSet(100, { moves: ['surf', 'thunderbolt'] })],
    Mimikyu: [tableSet(10, { moves: ['playrough'] }), tableSet(10, { moves: ['shadowsneak'] })],
    Ditto: [tableSet(20, { moves: ['transform'] })],
    Snorlax: [tableSet(60, { moves: ['bodyslam'] })],
  },
});

/** A view that fills only what the functions read: the side, and the opposing side's size and tracked team. */
function viewOf(seen: string[], size: number): PlayerView {
  const team = seen.map((firstSpecies, i) => ({
    name: `mon${i}`,
    firstSpecies,
    species: firstSpecies,
    moves: [],
    item: { state: 'unseen' },
    ability: null,
    teraType: null,
    effects: [],
  }));
  return { side: 'p1', tracked: { sides: { p1: { team: [], size: 6 }, p2: { team, size } } } } as unknown as PlayerView;
}

const sumCounts = (species: string): number => TABLE.species[species]!.reduce((total, s) => total + s.count, 0);

describe('unseenOf', () => {
  it('counts the side size less the Pokémon that have appeared', () => {
    expect(unseenOf(viewOf(['Garchomp', 'Pikachu'], 6), TABLE).count).toBe(4);
    expect(unseenOf(viewOf([], 3), TABLE).count).toBe(3);
  });

  it('weighs each species not seen by the sum of its counts, the weights summing to 1', () => {
    const { species } = unseenOf(viewOf(['Garchomp'], 6), TABLE);
    expect(species.map((s) => s.species)).toEqual(['Ditto', 'Mimikyu', 'Pikachu', 'Snorlax']);
    const total = sumCounts('Ditto') + sumCounts('Mimikyu') + sumCounts('Pikachu') + sumCounts('Snorlax');
    expect(total).toBe(200);
    for (const s of species) expect(s.weight).toBeCloseTo(sumCounts(s.species) / total, 12);
    expect(species.reduce((t, s) => t + s.weight, 0)).toBeCloseTo(1, 12);
  });

  it('leaves out every species seen', () => {
    const { species } = unseenOf(viewOf(['Garchomp', 'Pikachu', 'Ditto'], 6), TABLE);
    expect(species.map((s) => s.species)).toEqual(['Mimikyu', 'Snorlax']);
  });

  it('counts a seen Pokémon whose species the table lacks', () => {
    expect(unseenOf(viewOf(['Missingno', 'Garchomp'], 6), TABLE).count).toBe(4);
    expect(unseenOf(viewOf(['Missingno'], 6), TABLE).species.map((s) => s.species)).toHaveLength(5);
  });

  // Pins UNDECIDED behaviour (left to a measurement): a seen species does not rule out its other forms.
  it('pins undecided behaviour: a seen Greninja leaves Greninja-Bond in the unseen weights', () => {
    const forms = makeSetTable({
      format: toFormatId('gen9randombattle'),
      simulator: 'test',
      teams: 1000,
      firstSeed: 0,
      species: { Greninja: [tableSet(10, {})], 'Greninja-Bond': [tableSet(30, {})], Pikachu: [tableSet(60, {})] },
    });
    const { species } = unseenOf(viewOf(['Greninja'], 6), forms);
    expect(species.map((s) => s.species)).toEqual(['Greninja-Bond', 'Pikachu']);
    expect(species[0]!.weight).toBeCloseTo(0.3 / 0.9, 12);
  });
});

describe('drawUnseen', () => {
  const view = viewOf(['Garchomp', 'Pikachu'], 5);
  const unseen = unseenOf(view, TABLE);
  const beliefs = beliefsOf(view, TABLE);

  it('draws count different species, none seen, each with a set of its species', () => {
    for (let seed = 0; seed < 50; seed++) {
      const draw = drawUnseen(beliefs, unseen, TABLE, mulberry32(seed));
      const names = draw.unseen.map((u) => u.species);
      expect(names).toHaveLength(3);
      expect(new Set(names).size).toBe(3);
      expect(names).not.toContain('Garchomp');
      expect(names).not.toContain('Pikachu');
      for (const u of draw.unseen) {
        expect(TABLE.species[u.species]!.map(({ count: _c, ...set }) => set)).toContainEqual(u.set);
      }
    }
  });

  it('gives the same draw for the same seed', () => {
    expect(drawUnseen(beliefs, unseen, TABLE, mulberry32(7))).toEqual(drawUnseen(beliefs, unseen, TABLE, mulberry32(7)));
  });

  it('draws different species by weight', () => {
    const one = { count: 1, species: unseen.species };
    const hits = new Map<string, number>();
    for (let seed = 0; seed < 20000; seed++) {
      const name = drawUnseen(beliefs, one, TABLE, mulberry32(seed)).unseen[0]!.species;
      hits.set(name, (hits.get(name) ?? 0) + 1);
    }
    // Garchomp and Pikachu are seen: Snorlax 60, Ditto 20, Mimikyu 20 of 100.
    expect([...hits.keys()].sort()).toEqual(['Ditto', 'Mimikyu', 'Snorlax']);
    expect(hits.get('Snorlax')! / 20000).toBeCloseTo(0.6, 2);
  });

  it('draws the sets of the Pokémon that have appeared as sampleSets does', () => {
    const draw = drawUnseen(beliefs, unseen, TABLE, mulberry32(3));
    expect(draw.seen).toEqual(sampleSets(beliefs, mulberry32(3)));
  });

  it('draws nothing when none have not appeared', () => {
    const full = viewOf(['Garchomp', 'Pikachu'], 2);
    const none = unseenOf(full, TABLE);
    expect(none.count).toBe(0);
    expect(drawUnseen(beliefsOf(full, TABLE), none, TABLE, mulberry32(1)).unseen).toEqual([]);
  });

  it('throws when more are wanted than species remain', () => {
    expect(() => drawUnseen(beliefs, { count: 4, species: unseen.species }, TABLE, mulberry32(1))).toThrow(RangeError);
  });
});
