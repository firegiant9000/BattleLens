import { describe, expect, it } from 'vitest';
import type { SideId } from '@battlelens/core';
import type { BattleTruth, EffectsTruth, PokemonTruth } from '@battlelens/sim-adapter';
import type { TrackedBattle, TrackedPokemon } from '@battlelens/tracker';
import { HAZARD_IDS, TRACKER_CHECKS, trackerMismatches } from '../src/index.js';

const ZERO = { atk: 0, def: 0, spa: 0, spd: 0, spe: 0, accuracy: 0, evasion: 0 };
const STATS = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };

function truthMon(hp: number, maxHp: number, moves: string[]): PokemonTruth {
  return {
    name: 'Pikachu',
    fainted: hp === 0,
    created: { moves, item: '', ability: 'static', teraType: null, level: 80, evs: STATS, ivs: STATS, nature: '' },
    species: 'Pikachu',
    item: '',
    terastallized: null,
    moves: moves.map((id) => ({ id, pp: 10, maxPp: 10 })),
    volatiles: {},
    level: 80,
    ability: 'static',
    baseAbility: 'static',
    nature: '',
    evs: STATS,
    ivs: STATS,
    boosts: ZERO,
    status: '',
    hp,
    maxHp,
    gender: 'N',
    transformed: false,
    stats: { atk: 1, def: 1, spa: 1, spd: 1, spe: 1 },
  };
}

function viewMon(hp: number, maxHp: number, moves: string[]): TrackedPokemon {
  return {
    name: 'Pikachu',
    firstSpecies: 'Pikachu',
    level: 100,
    fainted: false,
    species: 'Pikachu',
    hp,
    maxHp,
    status: '',
    boosts: ZERO,
    moves,
    item: { state: 'unseen' },
    ability: null,
    teraType: null,
    moveUses: Object.fromEntries(moves.map((move) => [move, 0])),
  };
}

/** A tracked side holding only its active Pokémon, as the checks read it. */
function viewSide(active: TrackedPokemon | null, conditions: readonly string[]): TrackedBattle['sides'][SideId] {
  return {
    active,
    activeIndex: active === null ? null : 0,
    team: active === null ? [] : [active],
    size: 6,
    faintedCount: 0,
    conditions,
  };
}

interface Overrides {
  /** Changes to the tracker's p1 and p2 active Pokémon, `null` for none. */
  readonly viewP1?: Partial<TrackedPokemon> | null;
  readonly viewP2?: Partial<TrackedPokemon> | null;
  readonly truthP1?: Partial<PokemonTruth> | null;
  readonly truthP2?: Partial<PokemonTruth> | null;
  readonly viewWeather?: string | null;
  readonly truthWeather?: string | null;
  readonly viewConditions?: Partial<Record<SideId, readonly string[]>>;
  readonly truthConditions?: Partial<Record<SideId, EffectsTruth>>;
  /** The truth's Pokémon on the bench; the team is the active Pokémon followed by these. */
  readonly truthBench?: Partial<Record<SideId, readonly PokemonTruth[]>>;
}

/** A matching pair: p1 at 211/300 exactly, p2 at truth 100/200 and view 50/100, no weather, no conditions. */
function pair(o: Overrides = {}): { view: TrackedBattle; truth: BattleTruth } {
  const mon = <T extends object>(base: T, change: Partial<T> | null | undefined): T | null =>
    change === null ? null : { ...base, ...change };
  const view: TrackedBattle = {
    turn: 3,
    weather: o.viewWeather === undefined ? null : o.viewWeather,
    sides: {
      p1: viewSide(mon(viewMon(211, 300, ['tackle', 'surf']), o.viewP1), o.viewConditions?.p1 ?? []),
      p2: viewSide(mon(viewMon(50, 100, ['thunderbolt']), o.viewP2), o.viewConditions?.p2 ?? []),
    },
  };
  const side = (id: SideId, active: PokemonTruth | null): BattleTruth['sides'][SideId] => ({
    active,
    team: [...(active ? [active] : []), ...(o.truthBench?.[id] ?? [])],
    conditions: o.truthConditions?.[id] ?? {},
    slotConditions: {},
  });
  const truth: BattleTruth = {
    field: {},
    weather: o.truthWeather == null ? null : { id: o.truthWeather },
    terrain: null,
    sides: {
      p1: side('p1', mon(truthMon(211, 300, ['tackle', 'surf']), o.truthP1)),
      p2: side('p2', mon(truthMon(100, 200, ['thunderbolt', 'surf']), o.truthP2)),
    },
  };
  return { view, truth };
}

const checks = (r: ReturnType<typeof trackerMismatches>): string[] | undefined => r?.map((m) => m.check);

function run(o: Overrides = {}, own: SideId = 'p1'): ReturnType<typeof trackerMismatches> {
  const { view, truth } = pair(o);
  return trackerMismatches(view, truth, own);
}

describe('trackerMismatches', () => {
  it('lists the check names and hazard ids', () => {
    expect(TRACKER_CHECKS).toEqual(['ownHp', 'oppHp', 'status', 'boosts', 'weather', 'hazards', 'movesSubset']);
    expect(HAZARD_IDS).toEqual(['stealthrock', 'spikes', 'toxicspikes', 'stickyweb']);
  });

  it('reports all seven checks, in order, when every one fails', () => {
    const result = run({
      viewP1: { hp: 210, status: 'par' },
      viewP2: { hp: 90, boosts: { ...ZERO, spe: 1 }, moves: ['earthquake'] },
      viewWeather: 'sunnyday',
      viewConditions: { p2: ['spikes'] },
    });
    expect(checks(result)).toEqual([...TRACKER_CHECKS]);
  });

  describe('with own p2', () => {
    const swap = <T>(sides: Record<SideId, T>): Record<SideId, T> => ({ p1: sides.p2, p2: sides.p1 });
    // After the swap, p2 is the own side at 211/300 and p1 the opposing side; the overrides name the
    // sides before the swap, so viewP1 and truthP1 change what becomes p2.
    const swapped = (o: Overrides): string[] | undefined => {
      const { view, truth } = pair(o);
      return checks(trackerMismatches({ ...view, sides: swap(view.sides) }, { ...truth, sides: swap(truth.sides) }, 'p2'));
    };

    it('checks own HP on p2', () => expect(swapped({ viewP1: { hp: 210 } })).toEqual(['ownHp']));
    it('checks opposing HP on p1', () => expect(swapped({ viewP2: { hp: 90 } })).toEqual(['oppHp']));
    it('checks the moves of p1, the opposing side', () => {
      expect(swapped({ viewP2: { moves: ['earthquake'] } })).toEqual(['movesSubset']);
    });
    it('does not check the moves of p2, the own side', () => {
      expect(swapped({ viewP1: { moves: ['earthquake'] } })).toEqual([]);
    });
  });

  it('gives an empty list for a matching pair', () => {
    expect(run()).toEqual([]);
  });

  it('gives an empty list for a matching pair built the other way round, with own p2', () => {
    const { view, truth } = pair();
    const swap = <T>(sides: Record<SideId, T>): Record<SideId, T> => ({ p1: sides.p2, p2: sides.p1 });
    expect(
      trackerMismatches({ ...view, sides: swap(view.sides) }, { ...truth, sides: swap(truth.sides) }, 'p2'),
    ).toEqual([]);
  });

  describe('ownHp', () => {
    it('fails when hp is off by one, and reports only ownHp', () => {
      const result = run({ viewP1: { hp: 210 } });
      expect(checks(result)).toEqual(['ownHp']);
      expect(result?.[0]?.detail).toBe('own hp tracker 210/300 truth 211/300');
    });

    it('fails when maxHp differs, and reports only ownHp', () => {
      expect(checks(run({ viewP1: { maxHp: 301 } }))).toEqual(['ownHp']);
    });
  });

  describe('oppHp', () => {
    const against = (viewHp: number): string[] | undefined =>
      checks(run({ truthP2: { hp: 50, maxHp: 200 }, viewP2: { hp: viewHp, maxHp: 100 } }));

    it('passes exactly one point above', () => expect(against(26)).toEqual([]));
    it('fails more than one point above', () => expect(against(27)).toEqual(['oppHp']));
    it('passes exactly one point below', () => expect(against(24)).toEqual([]));
    it('fails more than one point below', () => expect(against(23)).toEqual(['oppHp']));

    it('fails when the view maxHp is 0, which gives NaN', () => {
      const result = run({ viewP2: { hp: 0, maxHp: 0 } });
      expect(checks(result)).toEqual(['oppHp']);
    });

    it('fails when the view hp is not a number', () => {
      expect(checks(run({ viewP2: { hp: Number.NaN, maxHp: 100 } }))).toEqual(['oppHp']);
    });

    // 11/150 and 4/48 are exactly one point apart; as floating-point percentages they come out further.
    it('passes exactly one point apart on a 48-step scale', () => {
      expect(checks(run({ truthP2: { hp: 11, maxHp: 150 }, viewP2: { hp: 4, maxHp: 48 } }))).toEqual([]);
    });

    it('fails more than one point apart on a 48-step scale', () => {
      expect(checks(run({ truthP2: { hp: 11, maxHp: 150 }, viewP2: { hp: 5, maxHp: 48 } }))).toEqual(['oppHp']);
    });
  });

  describe('status', () => {
    it('fails on a difference on the own side', () => {
      const result = run({ viewP1: { status: 'par' } });
      expect(checks(result)).toEqual(['status']);
      expect(result?.[0]?.detail).toBe("p1 status tracker 'par' truth ''");
    });

    it('fails on a difference on the opposing side', () => {
      expect(checks(run({ truthP2: { status: 'brn' } }))).toEqual(['status']);
    });

    it('gives one entry when both sides differ', () => {
      const result = run({ viewP1: { status: 'par' }, truthP2: { status: 'brn' } });
      expect(checks(result)).toEqual(['status']);
      expect(result?.[0]?.detail).toContain('p1');
      expect(result?.[0]?.detail).toContain('p2');
    });
  });

  describe('boosts', () => {
    it('fails on an atk difference on the own side', () => {
      expect(checks(run({ viewP1: { boosts: { ...ZERO, atk: 1 } } }))).toEqual(['boosts']);
    });

    it('fails on an evasion difference on the opposing side', () => {
      expect(checks(run({ truthP2: { boosts: { ...ZERO, evasion: -1 } } }))).toEqual(['boosts']);
    });

    it.each(['atk', 'def', 'spa', 'spd', 'spe', 'accuracy', 'evasion'] as const)(
      'compares the %s stage on each side',
      (stage) => {
        expect(checks(run({ viewP1: { boosts: { ...ZERO, [stage]: 1 } } }))).toEqual(['boosts']);
        expect(checks(run({ viewP2: { boosts: { ...ZERO, [stage]: -1 } } }))).toEqual(['boosts']);
      },
    );
  });

  describe('weather', () => {
    it('fails for none against an id', () => {
      const result = run({ truthWeather: 'raindance' });
      expect(checks(result)).toEqual(['weather']);
      expect(result?.[0]?.detail).toBe('weather tracker none truth raindance');
    });

    it('fails for one id against another', () => {
      expect(checks(run({ viewWeather: 'sunnyday', truthWeather: 'raindance' }))).toEqual(['weather']);
    });

    it('does not accept a prefix', () => {
      expect(checks(run({ viewWeather: 'rain', truthWeather: 'raindance' }))).toEqual(['weather']);
    });

    it('passes for equal ids', () => {
      expect(run({ viewWeather: 'sandstorm', truthWeather: 'sandstorm' })).toEqual([]);
    });

    it('passes for none against none', () => {
      expect(run({ viewWeather: null, truthWeather: null })).toEqual([]);
    });
  });

  describe('hazards', () => {
    it.each(['p1', 'p2'] as const)('fails when the tracker lacks a hazard on %s', (side) => {
      expect(checks(run({ truthConditions: { [side]: { stealthrock: {} } } }))).toEqual(['hazards']);
    });

    it('fails when the tracker invented a hazard', () => {
      expect(checks(run({ viewConditions: { p1: ['toxicspikes'] } }))).toEqual(['hazards']);
    });

    it('gives one entry for both sides, with the detail in the round-2 manner', () => {
      const result = run({
        viewConditions: { p2: ['spikes'] },
        truthConditions: { p2: { spikes: {}, stealthrock: {} } },
      });
      expect(result).toEqual([{ check: 'hazards', detail: 'p2 hazards tracker spikes truth stealthrock,spikes' }]);
    });

    it('does not fail on a difference in reflect only', () => {
      expect(run({ truthConditions: { p1: { reflect: {} } }, viewConditions: { p2: ['lightscreen'] } })).toEqual([]);
    });

    it('is not fooled by a hazard on the truth conditions prototype', () => {
      const inherited: EffectsTruth = Object.create({ spikes: {} }) as EffectsTruth;
      expect(run({ truthConditions: { p1: inherited } })).toEqual([]);
    });
  });

  describe('movesSubset', () => {
    it('fails for an opposing move the truth does not have', () => {
      const result = run({ viewP2: { moves: ['thunderbolt', 'earthquake'] } });
      expect(checks(result)).toEqual(['movesSubset']);
    });

    it('passes when the truth active is transformed', () => {
      expect(run({ viewP2: { moves: ['earthquake'] }, truthP2: { transformed: true } })).toEqual([]);
    });

    it('passes when the truth active has a mimic volatile', () => {
      expect(run({ viewP2: { moves: ['earthquake'] }, truthP2: { volatiles: { mimic: {} } } })).toEqual([]);
    });

    it('does not fail for an own move the truth does not have', () => {
      expect(run({ viewP1: { moves: ['earthquake'] } })).toEqual([]);
    });

    describe('with an Illusion user', () => {
      const zoroark: PokemonTruth = { ...truthMon(150, 150, ['hypervoice']), ability: 'illusion', baseAbility: 'illusion' };
      const garchomp = truthMon(300, 300, ['earthquake']);

      it('fails for a move of an opposing teammate when the opposing team has no Illusion user', () => {
        const result = run({ viewP2: { moves: ['earthquake'] }, truthBench: { p2: [garchomp] } });
        expect(checks(result)).toEqual(['movesSubset']);
        expect(result?.[0]?.detail).toBe('p2 moves tracker earthquake not in truth thunderbolt,surf');
      });

      it('passes for a move of any opposing Pokémon when the opposing team has one', () => {
        const truthBench = { p2: [garchomp, zoroark] };
        expect(run({ viewP2: { moves: ['hypervoice'] }, truthBench })).toEqual([]);
        expect(run({ viewP2: { moves: ['earthquake', 'thunderbolt'] }, truthBench })).toEqual([]);
      });

      it('still fails for a move that no opposing Pokémon has', () => {
        const result = run({ viewP2: { moves: ['hypervoice', 'tackle'] }, truthBench: { p2: [garchomp, zoroark] } });
        expect(checks(result)).toEqual(['movesSubset']);
        expect(result?.[0]?.detail).toBe(
          "p2 moves tracker tackle not in the moves of p2's team thunderbolt,surf,earthquake,hypervoice",
        );
      });

      it('goes by the base ability, so an Illusion user whose ability was replaced still counts', () => {
        const mummified = { ...zoroark, ability: 'mummy' };
        expect(run({ viewP2: { moves: ['hypervoice'] }, truthBench: { p2: [mummified] } })).toEqual([]);
        const copied = { ...garchomp, ability: 'illusion' };
        expect(checks(run({ viewP2: { moves: ['earthquake'] }, truthBench: { p2: [copied] } }))).toEqual(['movesSubset']);
      });

      it('is not relaxed by an Illusion user on the own team', () => {
        const truthBench = { p1: [zoroark], p2: [garchomp] };
        expect(checks(run({ viewP2: { moves: ['hypervoice'] }, truthBench }))).toEqual(['movesSubset']);
        expect(checks(run({ viewP2: { moves: ['earthquake'] }, truthBench }))).toEqual(['movesSubset']);
      });

      it('applies when the Illusion user is the active Pokémon', () => {
        // The tracker shows the imitated Garchomp's earlier move while the truth's active is Zoroark.
        const truthP2 = { ...zoroark, hp: 100, maxHp: 200 };
        expect(run({ viewP2: { moves: ['earthquake'] }, truthP2, truthBench: { p2: [garchomp] } })).toEqual([]);
      });
    });
  });

  describe('positions that are not compared', () => {
    it('gives null when the truth p1 active is null', () => {
      expect(run({ truthP1: null })).toBeNull();
    });

    it('gives null when the truth p2 active is null', () => {
      expect(run({ truthP2: null })).toBeNull();
    });

    it('gives null when p1 has 0 HP', () => {
      expect(run({ truthP1: { hp: 0 } })).toBeNull();
    });

    it('gives null when p2 has 0 HP', () => {
      expect(run({ truthP2: { hp: 0 } })).toBeNull();
    });
  });

  describe('a tracker with no active Pokémon', () => {
    it('fails the checks that need the own side when it is missing', () => {
      const result = run({ viewP1: null });
      expect(checks(result)).toEqual(['ownHp', 'status', 'boosts']);
      expect(result?.[0]?.detail).toBe('p1 tracker has no active Pokémon');
    });

    it('fails the checks that need the opposing side when it is missing', () => {
      expect(checks(run({ viewP2: null }))).toEqual(['oppHp', 'status', 'boosts', 'movesSubset']);
    });
  });

  it('reports two unrelated differences in TRACKER_CHECKS order', () => {
    expect(checks(run({ viewP1: { hp: 1 }, truthWeather: 'hail' }))).toEqual(['ownHp', 'weather']);
  });
});
