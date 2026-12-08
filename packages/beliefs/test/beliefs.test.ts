import { AdapterError, mulberry32, toFormatId } from '@battlelens/core';
import type { SideId } from '@battlelens/core';
import type { PlayerView } from '@battlelens/player-view';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { beliefsOf, makeSetTable, sampleSets, startBelief } from '../src/index.js';
import type { Belief, PokemonSet, SetTable, Spread, TableSet } from '../src/index.js';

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

const G1 = tableSet(50, { moves: ['earthquake', 'outrage', 'scaleshot', 'swordsdance'], item: 'lifeorb', ability: 'roughskin', teraType: 'Fire' });
const G2 = tableSet(30, { moves: ['dragonclaw', 'earthquake', 'stealthrock', 'swordsdance'], item: 'leftovers', ability: 'sandveil', teraType: 'Ground' });
const G3 = tableSet(20, { moves: ['earthquake', 'outrage', 'stealthrock', 'swordsdance'], item: 'lifeorb', ability: 'sandveil', teraType: 'Fire' });
const MIMIKYU = tableSet(10, { moves: ['playrough', 'shadowsneak'], item: 'lifeorb', ability: 'disguise', teraType: 'Ghost' });

const tableOf = (species: Record<string, TableSet[]>): SetTable =>
  makeSetTable({ format: toFormatId('gen9randombattle'), simulator: 'test', teams: 1000, firstSeed: 0, species });

const TABLE = tableOf({
  Garchomp: [G1, G2, G3],
  Pikachu: [tableSet(100, { moves: ['surf', 'thunderbolt'], teraType: null })],
  Mimikyu: [MIMIKYU],
});

type Item =
  | { state: 'unseen' }
  | { state: 'held'; id: string; original: boolean }
  | { state: 'gone'; id: string | null; original: boolean };

interface Shown {
  name?: string;
  firstSpecies: string;
  species?: string;
  moves?: string[];
  item?: Item;
  ability?: { id: string; original: boolean } | null;
  teraType?: string | null;
  effects?: string[];
}

/** A view that fills only what beliefsOf reads: the side and the opposing side's tracked team. */
function viewOf(shown: Shown[], side: SideId = 'p1'): PlayerView {
  const team = shown.map((s, i) => ({
    name: s.name ?? `mon${i}`,
    firstSpecies: s.firstSpecies,
    species: s.species ?? s.firstSpecies,
    moves: s.moves ?? [],
    item: s.item ?? { state: 'unseen' },
    ability: s.ability ?? null,
    teraType: s.teraType ?? null,
    effects: (s.effects ?? []).map((id) => ({ id, began: 1, move: null })),
  }));
  const empty = { team: [] };
  return { side, tracked: { sides: { [side]: empty, [side === 'p1' ? 'p2' : 'p1']: { team } } } } as unknown as PlayerView;
}

const one = (shown: Shown, table: SetTable = TABLE): Belief => {
  const beliefs = beliefsOf(viewOf([shown]), table);
  expect(beliefs).toHaveLength(1);
  return beliefs[0]!;
};

const plainOf = ({ count: _count, ...set }: TableSet): PokemonSet => set;
const sum = (belief: Belief): number => belief.sets.reduce((total, w) => total + w.weight, 0);

describe('startBelief', () => {
  it('is the belief with no evidence: the start of beliefsOf, for the species a Pokémon was first shown as', () => {
    const start = startBelief('Garchomp', 'Garchomp', TABLE);
    expect(start).toEqual(one({ firstSpecies: 'Garchomp', name: 'Garchomp' }));
    expect(start.fits).toBe(true);
    expect(start.sets.map((w) => w.weight)).toEqual([0.5, 0.3, 0.2]);
  });

  it('throws unlisted-species for a species the table lacks', () => {
    expect(() => startBelief('x', 'Missingno', TABLE)).toThrow(AdapterError);
  });
});

describe('beliefsOf', () => {
  it("with no evidence, the belief is the table's sets by count", () => {
    const belief = one({ firstSpecies: 'Garchomp', name: 'Garchomp' });
    expect(belief.name).toBe('Garchomp');
    expect(belief.species).toBe('Garchomp');
    expect(belief.fits).toBe(true);
    expect(belief.sets.map((w) => w.set)).toEqual([G1, G2, G3].map(plainOf));
    expect(belief.sets.map((w) => w.weight)).toEqual([0.5, 0.3, 0.2]);
  });

  it('is about the opposing side, one belief per tracked Pokémon in its order', () => {
    const view = viewOf([{ firstSpecies: 'Pikachu', name: 'b' }, { firstSpecies: 'Garchomp', name: 'a' }], 'p2');
    expect(beliefsOf(view, TABLE).map((b) => b.name)).toEqual(['b', 'a']);
  });

  it.each([
    ['a shown move', { moves: ['outrage'] }, [G1, G3]],
    ['an original item held', { item: { state: 'held', id: 'lifeorb', original: true } }, [G1, G3]],
    ['an original item gone', { item: { state: 'gone', id: 'lifeorb', original: true } }, [G1, G3]],
    ['an original ability', { ability: { id: 'roughskin', original: true } }, [G1]],
    ['a Tera type', { teraType: 'Ground' }, [G2]],
  ] as [string, Partial<Shown>, TableSet[]][])(
    '%s removes exactly the sets without it, and the rest keep their proportions and sum to 1',
    (_label, evidence, kept) => {
      const belief = one({ firstSpecies: 'Garchomp', ...evidence });
      const total = kept.reduce((t, s) => t + s.count, 0);
      expect(belief.fits).toBe(true);
      expect(belief.sets.map((w) => w.set)).toEqual(kept.map(plainOf));
      kept.forEach((s, i) => expect(belief.sets[i]!.weight).toBeCloseTo(s.count / total, 12));
      expect(sum(belief)).toBeCloseTo(1, 12);
    },
  );

  it('an item that is not original, and an item gone without an id, remove nothing', () => {
    const start = one({ firstSpecies: 'Garchomp' });
    expect(one({ firstSpecies: 'Garchomp', item: { state: 'held', id: 'sitrusberry', original: false } })).toEqual(start);
    expect(one({ firstSpecies: 'Garchomp', item: { state: 'gone', id: 'sitrusberry', original: false } })).toEqual(start);
    expect(one({ firstSpecies: 'Garchomp', item: { state: 'gone', id: null, original: true } })).toEqual(start);
    expect(one({ firstSpecies: 'Garchomp', ability: { id: 'levitate', original: false } })).toEqual(start);
  });

  it('an ability is not evidence while the Pokémon shows another forme than it started in', () => {
    const start = one({ firstSpecies: 'Garchomp' });
    expect(one({ firstSpecies: 'Garchomp', species: 'Garchomp-Mega', ability: { id: 'sandforce', original: true } })).toEqual(start);
  });

  it('the As One abilities the stream shows match the one the set has', () => {
    const table = tableOf({ Calyrex: [tableSet(5, { ability: 'asoneglastrier' }), tableSet(4, { ability: 'asonespectrier' })] });
    const belief = one({ firstSpecies: 'Calyrex', ability: { id: 'chillingneigh', original: true } }, table);
    expect(belief.fits).toBe(true);
    expect(belief.sets.map((w) => w.set.ability)).toEqual(['asoneglastrier']);
    // Unnerve is part of both.
    const both = one({ firstSpecies: 'Calyrex', ability: { id: 'unnerve', original: true } }, table);
    expect(both.sets.map((w) => w.set.ability)).toEqual(['asoneglastrier', 'asonespectrier']);
  });

  it('moves are not evidence while the view shows another species with an ability that is not original, or lists transform or mimic', () => {
    const start = one({ firstSpecies: 'Garchomp' });
    const copied = { firstSpecies: 'Garchomp', species: 'Politoed', moves: ['flamethrower'] };
    expect(one({ ...copied, ability: { id: 'drizzle', original: false } })).toEqual(start);
    expect(one({ ...copied, ability: null })).toEqual(start);
    expect(one({ firstSpecies: 'Garchomp', moves: ['transform', 'flamethrower'] })).toEqual(start);
    expect(one({ firstSpecies: 'Garchomp', moves: ['mimic', 'flamethrower'] })).toEqual(start);
    // A forme change with its original ability is no copying: the moves still count.
    expect(one({ ...copied, ability: { id: 'sandforce', original: true } }).fits).toBe(false);
  });

  it('evidence that removes every set gives the start again, marked as not fitting', () => {
    const start = one({ firstSpecies: 'Garchomp' });
    const belief = one({ firstSpecies: 'Garchomp', moves: ['flamethrower'] });
    expect(belief.fits).toBe(false);
    expect(belief.sets).toEqual(start.sets);
    expect(sum(belief)).toBeCloseTo(1, 12);
  });

  it('moves listed under an Illusion that fit no set of the imitated species mark it as not fitting, and nothing throws', () => {
    const belief = one({ firstSpecies: 'Pikachu', moves: ['flamethrower', 'nightdaze'] });
    expect(belief.fits).toBe(false);
    expect(belief.sets).toHaveLength(1);
  });

  it('looks a Pokémon up by the species it was first shown as', () => {
    const belief = one({ firstSpecies: 'Mimikyu', species: 'Mimikyu-Busted' }, TABLE);
    expect(belief.species).toBe('Mimikyu');
    expect(belief.sets.map((w) => w.set)).toEqual([plainOf(MIMIKYU)]);
  });

  it('a species the table lacks throws unlisted-species, naming it', () => {
    const view = viewOf([{ firstSpecies: 'Missingno' }]);
    expect(() => beliefsOf(view, TABLE)).toThrow(AdapterError);
    expect(() => beliefsOf(view, TABLE)).toThrow(/Missingno/);
    try {
      beliefsOf(view, TABLE);
    } catch (error) {
      expect((error as AdapterError).reason).toBe('unlisted-species');
    }
    expect(() => beliefsOf(viewOf([{ firstSpecies: '__proto__' }]), TABLE)).toThrow(AdapterError);
  });

  it('a species whose listed sets are all empty throws unlisted-species', () => {
    const table = tableOf({ Pikachu: [] });
    let reason: unknown = null;
    try {
      beliefsOf(viewOf([{ firstSpecies: 'Pikachu' }]), table);
    } catch (error) {
      expect(error).toBeInstanceOf(AdapterError);
      reason = (error as AdapterError).reason;
    }
    expect(reason).toBe('unlisted-species');
  });
});

describe('beliefsOf: a first-shown forme stands for every table key it can be', () => {
  const alike = (count: number, move: string): TableSet => tableSet(count, { moves: [move] });

  it('Greninja shown first is a Greninja or a Greninja-Bond', () => {
    const table = tableOf({ Greninja: [alike(7, 'a')], 'Greninja-Bond': [alike(3, 'b')] });
    const belief = one({ firstSpecies: 'Greninja' }, table);
    expect(belief.sets.map((w) => w.set.moves)).toEqual([['a'], ['b']]);
    expect(belief.sets.map((w) => w.weight)).toEqual([0.7, 0.3]);
    expect(belief.species).toBe('Greninja');
  });

  it('Rockruff shown first is a Rockruff or a Rockruff-Dusk, and either key alone is enough', () => {
    expect(one({ firstSpecies: 'Rockruff' }, tableOf({ 'Rockruff-Dusk': [alike(3, 'b')] })).sets).toHaveLength(1);
    expect(one({ firstSpecies: 'Rockruff' }, tableOf({ Rockruff: [alike(3, 'b')] })).sets).toHaveLength(1);
  });

  it('Terapagos shown first is a Terapagos or a Terapagos-Terastal', () => {
    const table = tableOf({ Terapagos: [alike(2, 'a')], 'Terapagos-Terastal': [alike(1, 'b')] });
    expect(one({ firstSpecies: 'Terapagos' }, table).sets).toHaveLength(2);
  });

  it.each(['Minior', 'Minior-Blue', 'Minior-Green', 'Minior-Indigo', 'Minior-Orange', 'Minior-Violet', 'Minior-Yellow'])(
    '%s shown first is that colour or a Minior-Meteor',
    (shown) => {
      const table = tableOf({ [shown]: [alike(5, 'a')], 'Minior-Meteor': [alike(5, 'b')] });
      expect(one({ firstSpecies: shown }, table).sets.map((w) => w.set.moves)).toEqual([['a'], ['b']]);
    },
  );

  it('a set under two keys has its counts added, and the order is count descending, then setKey', () => {
    const shared = tableSet(4, { moves: ['x'] });
    const table = tableOf({
      Greninja: [shared, alike(3, 'a')],
      'Greninja-Bond': [{ ...shared, count: 1 }, alike(2, 'c')],
    });
    const belief = one({ firstSpecies: 'Greninja' }, table);
    expect(belief.sets.map((w) => w.set.moves)).toEqual([['x'], ['a'], ['c']]);
    expect(belief.sets.map((w) => w.weight)).toEqual([0.5, 0.3, 0.2]);
  });

  it('with the same count the order is by setKey, whichever key a set came from', () => {
    const table = tableOf({ Terapagos: [alike(1, 'b')], 'Terapagos-Terastal': [alike(1, 'a')] });
    expect(one({ firstSpecies: 'Terapagos' }, table).sets.map((w) => w.set.moves)).toEqual([['a'], ['b']]);
  });

  it('a candidate key the table lacks is skipped, and only when none is listed does it throw', () => {
    expect(one({ firstSpecies: 'Minior-Blue' }, tableOf({ 'Minior-Meteor': [alike(1, 'a')] })).sets).toHaveLength(1);
    expect(() => beliefsOf(viewOf([{ firstSpecies: 'Greninja' }]), tableOf({ Pikachu: [alike(1, 'a')] }))).toThrow(/Greninja/);
  });

  it('a species with no map entry is only itself: Greninja-Bond shown first would not find Greninja', () => {
    const table = tableOf({ Greninja: [alike(1, 'a')] });
    expect(() => beliefsOf(viewOf([{ firstSpecies: 'Greninja-Bond' }]), table)).toThrow(AdapterError);
  });
});

describe('sampleSets', () => {
  const beliefs = (): Belief[] =>
    beliefsOf(viewOf([{ firstSpecies: 'Garchomp' }, { firstSpecies: 'Pikachu' }, { firstSpecies: 'Mimikyu' }]), TABLE);

  it('sampling with the same seed gives the same sets, one draw per Pokémon', () => {
    expect(sampleSets(beliefs(), mulberry32(5))).toEqual(sampleSets(beliefs(), mulberry32(5)));
    let calls = 0;
    const sets = sampleSets(beliefs(), () => {
      calls += 1;
      return 0.5;
    });
    expect(calls).toBe(3);
    expect(sets).toHaveLength(3);
  });

  it('a draw of 0 takes the first set and a draw just under 1 the last', () => {
    const [garchomp] = beliefs();
    expect(sampleSets([garchomp!], () => 0)).toEqual([plainOf(G1)]);
    expect(sampleSets([garchomp!], () => 1 - 2 ** -53)).toEqual([plainOf(G3)]);
    expect(sampleSets([garchomp!], () => 0.5)).toEqual([plainOf(G2)]);
    expect(sampleSets([garchomp!], () => 0.49)).toEqual([plainOf(G1)]);
  });

  it('a draw just under 1 takes the last set even where the weights add up to a little less than 1', () => {
    const third = 1 / 3;
    const belief: Belief = {
      name: 'x',
      species: 'X',
      fits: true,
      sets: [G1, G2, G3].map((s) => ({ set: plainOf(s), weight: third })),
    };
    expect(sampleSets([belief], () => 1 - 2 ** -53)).toEqual([plainOf(G3)]);
  });

  it.each([[1], [-0.1], [1.5], [Number.NaN], [Number.POSITIVE_INFINITY]])('a draw of %s is a RangeError', (draw) => {
    const [garchomp] = beliefs();
    expect(() => sampleSets([garchomp!], () => draw)).toThrow(RangeError);
  });
});

describe('beliefs under any evidence', () => {
  it('the weights sum to 1 and every set left holds the evidence', () => {
    const sets = [G1, G2, G3];
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2 }),
        fc.array(fc.integer({ min: 0, max: 3 }), { maxLength: 4 }),
        fc.boolean(),
        (index, picks, withExtra) => {
          const own = sets[index]!;
          const moves = [...new Set(picks.map((i) => own.moves[i]!))];
          if (withExtra) moves.push('flamethrower');
          const belief = one({ firstSpecies: 'Garchomp', moves });
          expect(sum(belief)).toBeCloseTo(1, 9);
          const holding = sets.filter((s) => moves.every((m) => s.moves.includes(m)));
          if (holding.length === 0) {
            expect(belief.fits).toBe(false);
            expect(belief.sets).toHaveLength(3);
          } else {
            expect(belief.fits).toBe(true);
            expect(belief.sets.map((w) => w.set)).toEqual(holding.map(plainOf));
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('beliefs are plain data', () => {
    const belief = one({ firstSpecies: 'Garchomp', moves: ['outrage'] });
    expect(JSON.parse(JSON.stringify(belief))).toEqual(belief);
    const sampled = sampleSets([belief], mulberry32(1));
    expect(JSON.parse(JSON.stringify(sampled))).toEqual(sampled);
  });
});
