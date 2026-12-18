import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { SideId } from '@battlelens/core';
import type { BattleTruth, EffectsTruth, PokemonTruth } from '@battlelens/sim-adapter';
import type { TrackedBattle, TrackedPokemon } from '@battlelens/tracker';
import { EFFECT_IDS, EMPTY_TURN_HISTORY, HAZARD_IDS, TRACKER_CHECKS, extendTurnHistory, trackerMismatches } from '../src/index.js';
import { teraUsedBy } from '../src/describe-truth.js';
import type { HistoryPoint, TruthHistory, TurnHistory } from '../src/index.js';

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
    activeTurns: 0,
    activeMoveActions: 0,
    lastItem: '',
    ateBerry: false,
    itemKnockedOff: false,
    abilityState: {},
    canTerastallize: null,
    baseSpecies: 'Pikachu',
    types: ['Electric'],
    illusion: null,
    lastMove: null,
    timesAttacked: 0,
    switchIns: 1,
    hp,
    maxHp,
    gender: '',
    shiny: false,
    transformed: false,
    transformedInto: null,
    stats: { atk: 1, def: 1, spa: 1, spd: 1, spe: 1 },
  };
}

function viewMon(hp: number, maxHp: number, moves: string[]): TrackedPokemon {
  return {
    name: 'Pikachu',
    firstSpecies: 'Pikachu',
    level: 80,
    gender: '',
    lastItem: '',
    ateBerry: false,
    transformedInto: null,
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
    enteredTurn: null,
    statusBegan: null,
    statusSource: null,
    effects: [],
  };
}

/** A tracked side: its active Pokémon followed by `bench`, as the checks read it; `size` is the truth's team length. */
function viewSide(
  active: TrackedPokemon | null,
  conditions: readonly string[],
  bench: readonly TrackedPokemon[],
  size: number,
): TrackedBattle['sides'][SideId] {
  const team = [...(active === null ? [] : [active]), ...bench];
  return {
    active,
    activeIndex: active === null ? null : 0,
    team,
    size,
    faintedCount: team.filter((pokemon) => pokemon.fainted).length,
    totalFainted: team.filter((pokemon) => pokemon.fainted).length,
    teraUsed: false,
    conditions,
    conditionStates: conditions.map((id) => ({ id, layers: 1, began: 0 })),
  };
}

/** A Pokémon on the bench of the truth, and the view of it. */
const benchTruth = (name: string, change: Partial<PokemonTruth> = {}): PokemonTruth => ({
  ...truthMon(100, 100, ['tackle']),
  name,
  species: name,
  ...change,
});
const benchView = (name: string, change: Partial<TrackedPokemon> = {}): TrackedPokemon => ({
  ...viewMon(100, 100, ['tackle']),
  name,
  firstSpecies: name,
  species: name,
  ...change,
});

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
  /** The tracker's Pokémon on the bench, after the active one. */
  readonly viewBench?: Partial<Record<SideId, readonly TrackedPokemon[]>>;
  /** The tracker's `teraUsed` per side; by default what the truth says, so only a test about it differs. */
  readonly viewTeraUsed?: Partial<Record<SideId, boolean>>;
}

/** A matching pair: p1 at 211/300 exactly, p2 at truth 100/200 and view 50/100, no weather, no conditions. */
function pair(o: Overrides = {}): { view: TrackedBattle; truth: BattleTruth } {
  const mon = <T extends object>(base: T, change: Partial<T> | null | undefined): T | null =>
    change === null ? null : { ...base, ...change };
  const view: TrackedBattle = {
    turn: 3,
    weather: o.viewWeather === undefined ? null : o.viewWeather,
    weatherBegan: o.viewWeather === undefined || o.viewWeather === null ? null : 0,
    terrain: null,
    fieldEffects: [],
    sides: {
      p1: viewSide(mon(viewMon(211, 300, ['tackle', 'surf']), o.viewP1), o.viewConditions?.p1 ?? [], o.viewBench?.p1 ?? [], 1 + (o.truthBench?.p1?.length ?? 0)),
      p2: viewSide(mon(viewMon(50, 100, ['thunderbolt']), o.viewP2), o.viewConditions?.p2 ?? [], o.viewBench?.p2 ?? [], 1 + (o.truthBench?.p2?.length ?? 0)),
    },
  };
  const side = (id: SideId, active: PokemonTruth | null): BattleTruth['sides'][SideId] => {
    const team = [...(active ? [active] : []), ...(o.truthBench?.[id] ?? [])];
    return {
      active,
      team,
      conditions: o.truthConditions?.[id] ?? {},
      slotConditions: {},
      pokemonLeft: 1 + (o.truthBench?.[id]?.length ?? 0),
      totalFainted: team.filter((pokemon) => pokemon.fainted).length,
    };
  };
  const truth: BattleTruth = {
    format: toFormatId('gen9randombattle'),
    field: {},
    weather: o.truthWeather == null ? null : { id: o.truthWeather },
    terrain: null,
    sides: {
      p1: side('p1', mon(truthMon(211, 300, ['tackle', 'surf']), o.truthP1)),
      p2: side('p2', mon(truthMon(100, 200, ['thunderbolt', 'surf']), o.truthP2)),
    },
  };
  const withTera = (id: SideId): TrackedBattle['sides'][SideId] => ({
    ...view.sides[id],
    teraUsed: o.viewTeraUsed?.[id] ?? teraUsedBy(truth.sides[id]),
    // The tracker counts `|faint|` lines, one per faint, so it has the truth's count; an Illusion user's shared entry does not change it.
    totalFainted: truth.sides[id].totalFainted,
  });
  return { view: { ...view, sides: { p1: withTera('p1'), p2: withTera('p2') } }, truth };
}

const checks = (r: ReturnType<typeof trackerMismatches>): string[] | undefined => r?.map((m) => m.check);

function run(o: Overrides = {}, own: SideId = 'p1', history?: TruthHistory): ReturnType<typeof trackerMismatches> {
  const { view, truth } = pair(o);
  return trackerMismatches(view, truth, own, history);
}

/** The shape the simulator gives a Pokémon after Mimic (read from a scripted battle): the set lists Mimic, the slot holds the copied move, volatiles are empty. */
const MIMICKED: Partial<PokemonTruth> = {
  created: { ...truthMon(1, 1, []).created, moves: ['mimic', 'thunderbolt'] },
  moves: [
    { id: 'surf', pp: 15, maxPp: 15 },
    { id: 'thunderbolt', pp: 10, maxPp: 10 },
  ],
  volatiles: {},
};

const SEVEN = ['ownHp', 'oppHp', 'status', 'boosts', 'weather', 'hazards', 'movesSubset'];
const EIGHT = ['team', 'counts', 'level', 'fainted', 'item', 'ability', 'teraType', 'moveUses'];
const SEVEN_TURN = ['entered', 'statusBegan', 'effects', 'conditionStates', 'terrain', 'fieldEffects', 'weatherBegan'];

describe('trackerMismatches', () => {
  it('lists the hazard ids', () => {
    expect(HAZARD_IDS).toEqual(['stealthrock', 'spikes', 'toxicspikes', 'stickyweb']);
  });

  it('TRACKER_CHECKS lists the seven, the eight, the seven turn checks and then teraUsed and gender, in order', () => {
    expect(TRACKER_CHECKS).toEqual([...SEVEN, ...EIGHT, ...SEVEN_TURN, 'teraUsed', 'gender', 'lastItem', 'ateBerry', 'transformedInto']);
    expect(TRACKER_CHECKS).toHaveLength(27);
  });

  it('reports all seven first checks, in order, when every one fails', () => {
    const result = run({
      viewP1: { hp: 210, status: 'par' },
      viewP2: { hp: 90, boosts: { ...ZERO, spe: 1 }, moves: ['earthquake'] },
      viewWeather: 'sunnyday',
      viewConditions: { p2: ['spikes'] },
    });
    // The invented p2 spikes fail conditionStates as well as hazards.
    expect(checks(result)).toEqual([...SEVEN, 'conditionStates']);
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
    it('passes for a Pokémon whose set lists Mimic even when its slots are back to the set (switched out and in again)', () => {
      const created = { ...truthMon(1, 1, []).created, moves: ['mimic', 'thunderbolt'] };
      expect(run({ viewP2: { moves: ['earthquake'] }, truthP2: { created } })).toEqual([]);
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
      // The condition ids differ too, so conditionStates fails with it.
      expect(checks(run({ truthConditions: { [side]: { stealthrock: {} } } }))).toEqual(['hazards', 'conditionStates']);
    });

    it('fails when the tracker invented a hazard', () => {
      expect(checks(run({ viewConditions: { p1: ['toxicspikes'] } }))).toEqual(['hazards', 'conditionStates']);
    });

    it('gives one entry for both sides, with the detail in the round-2 manner', () => {
      const result = run({
        viewConditions: { p2: ['spikes'] },
        truthConditions: { p2: { spikes: {}, stealthrock: {} } },
      });
      expect(result?.[0]).toEqual({ check: 'hazards', detail: 'p2 hazards tracker spikes truth stealthrock,spikes' });
      expect(checks(result)).toEqual(['hazards', 'conditionStates']);
    });

    it('does not fail hazards on a difference in reflect only (conditionStates does)', () => {
      expect(checks(run({ truthConditions: { p1: { reflect: {} } }, viewConditions: { p2: ['lightscreen'] } }))).toEqual(['conditionStates']);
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

    it('passes when the truth active has Mimicked: its slot holds the copied move and no volatile is added', () => {
      expect(run({ viewP2: { moves: ['earthquake'] }, truthP2: MIMICKED })).toEqual([]);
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
      expect(checks(result)).toEqual(['ownHp', 'status', 'boosts', 'team']);
      expect(result?.[0]?.detail).toBe('p1 tracker has no active Pokémon');
    });

    it('fails the checks that need the opposing side when it is missing', () => {
      expect(checks(run({ viewP2: null }))).toEqual(['oppHp', 'status', 'boosts', 'movesSubset', 'team']);
    });
  });

  describe('team', () => {
    it('fails for a tracked Pokémon the truth has no Pokémon of that name for', () => {
      const result = run({ viewBench: { p2: [benchView('Eevee')] }, truthBench: { p2: [benchTruth('Snorlax')] } });
      expect(checks(result)).toEqual(['team']);
      expect(result?.[0]?.detail).toContain('Eevee');
    });

    it('passes when every tracked Pokémon has one', () => {
      expect(run({ viewBench: { p2: [benchView('Eevee')] }, truthBench: { p2: [benchTruth('Eevee')] } })).toEqual([]);
    });

    it('fails when activeIndex does not name the truth active', () => {
      const { view, truth } = pair({
        viewBench: { p1: [benchView('Eevee')] },
        truthBench: { p1: [benchTruth('Eevee')] },
      });
      const p1 = { ...view.sides.p1, activeIndex: 1 };
      const result = trackerMismatches({ ...view, sides: { ...view.sides, p1 } }, truth, 'p1');
      expect(checks(result)).toEqual(['team']);
    });

    it('with a history, fails a firstSpecies that is not the history\'s', () => {
      const history: TruthHistory = { ...EMPTY_TURN_HISTORY, firstSpecies: { p1: { Pikachu: 'Pikachu' }, p2: { Pikachu: 'Raichu' } } };
      expect(checks(run({}, 'p1', history))).toEqual(['team']);
    });

    it('with a history, passes firstSpecies that are the history\'s', () => {
      const history: TruthHistory = { ...EMPTY_TURN_HISTORY, firstSpecies: { p1: { Pikachu: 'Pikachu' }, p2: { Pikachu: 'Pikachu' } } };
      expect(run({}, 'p1', history)).toEqual([]);
    });
  });

  it('an entry with no truth Pokémon of its name fails team when it is not a preview entry', () => {
    // Its name differs from its firstSpecies, so it was shown by a switch line; a species match may not rescue it.
    const result = run({
      viewBench: { p2: [benchView('Zamazent', { firstSpecies: 'Zamazenta' })] },
      truthBench: { p2: [benchTruth('Zamazenta', { species: 'Zamazenta' })] },
    });
    expect(checks(result)).toEqual(['team']);
  });

  describe('a team-preview entry, tracked under its species because the stream gave no name', () => {
    const truthBench = { p2: [benchTruth('Zamazenta', { species: 'Zamazenta-Crowned' })] };
    const history: TruthHistory = {
      ...EMPTY_TURN_HISTORY,
      firstSpecies: { p1: { Pikachu: 'Pikachu' }, p2: { Pikachu: 'Pikachu', Zamazenta: 'Zamazenta-Crowned' } },
    };
    it('is matched by species, the wildcard standing for any forme', () => {
      const viewBench = { p2: [benchView('Zamazenta-*', { firstSpecies: 'Zamazenta-*', species: 'Zamazenta-*' })] };
      expect(run({ truthBench, viewBench }, 'p1', history)).toEqual([]);
    });
    it('fails when no unmatched truth Pokémon has that species', () => {
      const viewBench = { p2: [benchView('Eevee-*', { firstSpecies: 'Eevee-*' })] };
      expect(checks(run({ truthBench, viewBench }, 'p1', history))).toContain('team');
    });
    it('is still held to the truth of the Pokémon it matches', () => {
      const viewBench = { p2: [benchView('Zamazenta-*', { firstSpecies: 'Zamazenta-*', level: 79 })] };
      expect(checks(run({ truthBench, viewBench }, 'p1', history))).toEqual(['level']);
    });
  });

  it('the checks that need a history are skipped without one', () => {
    expect(run({ viewP1: { firstSpecies: 'Raichu' } })).toEqual([]);
    const history: TruthHistory = { ...EMPTY_TURN_HISTORY, firstSpecies: { p1: { Pikachu: 'Pikachu' }, p2: { Pikachu: 'Pikachu' } } };
    expect(checks(run({ viewP1: { firstSpecies: 'Raichu' } }, 'p1', history))).toEqual(['team']);
  });

  describe('counts', () => {
    const faintedBench = { p1: [benchTruth('Eevee', { hp: 0, fainted: true })] };
    it('passes when size and faintedCount agree', () => {
      const viewBench = { p1: [benchView('Eevee', { fainted: true })] };
      expect(run({ truthBench: faintedBench, viewBench })).toEqual([]);
    });
    it('fails when faintedCount differs', () => {
      const result = run({ truthBench: faintedBench, viewBench: { p1: [benchView('Eevee')] } });
      expect(checks(result)).toEqual(['counts', 'fainted']);
      const { view, truth } = pair({ truthBench: faintedBench, viewBench: { p1: [benchView('Eevee', { fainted: true })] } });
      const p1 = { ...view.sides.p1, faintedCount: 0 };
      expect(checks(trackerMismatches({ ...view, sides: { ...view.sides, p1 } }, truth, 'p1'))).toEqual(['counts']);
    });

    it('fails when totalFainted is one off either way (T01-5)', () => {
      const { view, truth } = pair({ truthBench: faintedBench, viewBench: { p1: [benchView('Eevee', { fainted: true })] } });
      expect(trackerMismatches(view, truth, 'p1')).toEqual([]);
      for (const totalFainted of [0, 2]) {
        const p1 = { ...view.sides.p1, totalFainted };
        const result = trackerMismatches({ ...view, sides: { ...view.sides, p1 } }, truth, 'p1');
        expect(result?.map((m) => m.detail)).toEqual([`p1 totalFainted tracker ${totalFainted} truth 1`]);
      }
    });
    it('fails when size differs, on the opposing side too', () => {
      const { view, truth } = pair();
      const p2 = { ...view.sides.p2, size: 6 };
      expect(checks(trackerMismatches({ ...view, sides: { ...view.sides, p2 } }, truth, 'p1'))).toEqual(['counts']);
    });
  });

  describe('level', () => {
    it('fails for a level that is not the truth\'s, on the bench', () => {
      const result = run({
        viewBench: { p2: [benchView('Eevee', { level: 79 })] },
        truthBench: { p2: [benchTruth('Eevee', { level: 80 })] },
      });
      expect(checks(result)).toEqual(['level']);
    });
    it('passes for equal levels', () => {
      expect(run({ viewP1: { level: 80 } })).toEqual([]);
    });
  });

  describe('lastItem, ateBerry and transformedInto', () => {
    it('fails for a last item that is not the truth\'s', () => {
      const result = run({
        viewBench: { p2: [benchView('Eevee', { lastItem: 'sitrusberry' })] },
        truthBench: { p2: [benchTruth('Eevee', { lastItem: '' })] },
      });
      expect(checks(result)).toEqual(['lastItem']);
    });
    it('fails for a berry the truth did not eat', () => {
      const result = run({
        viewBench: { p2: [benchView('Eevee', { ateBerry: true })] },
        truthBench: { p2: [benchTruth('Eevee', { ateBerry: false })] },
      });
      expect(checks(result)).toEqual(['ateBerry']);
    });
    it('fails for a transform the truth does not have', () => {
      const result = run({
        viewBench: { p2: [benchView('Eevee', { transformedInto: 'Pikachu' })] },
        truthBench: { p2: [benchTruth('Eevee', { transformedInto: null })] },
      });
      expect(checks(result)).toEqual(['transformedInto']);
    });
    it('passes for equal values', () => {
      expect(run({ viewP1: { lastItem: 'sitrusberry', ateBerry: true, transformedInto: 'Pikachu' }, truthP1: { lastItem: 'sitrusberry', ateBerry: true, transformedInto: 'Pikachu' } })).toEqual([]);
    });
  });

  describe('gender', () => {
    it('fails for a gender that is not the truth\'s, on the bench', () => {
      const result = run({
        viewBench: { p2: [benchView('Eevee', { gender: '' })] },
        truthBench: { p2: [benchTruth('Eevee', { gender: 'M' })] },
      });
      expect(checks(result)).toEqual(['gender']);
    });
    it('passes for equal genders', () => {
      expect(run({ viewP1: { gender: '' } })).toEqual([]);
    });
  });

  describe('fainted', () => {
    it('fails when the tracker says fainted and the truth does not', () => {
      const result = run({ viewBench: { p1: [benchView('Eevee', { fainted: true })] }, truthBench: { p1: [benchTruth('Eevee')] } });
      expect(checks(result)).toContain('fainted');
    });
    it('passes when both say fainted', () => {
      const truthBench = { p1: [benchTruth('Eevee', { hp: 0, fainted: true })] };
      expect(run({ truthBench, viewBench: { p1: [benchView('Eevee', { fainted: true })] } })).toEqual([]);
    });
  });

  describe('item', () => {
    const held = (id: string, original = true): TrackedPokemon['item'] => ({ state: 'held', id, original });
    it('an item the view calls held that truth does not hold fails item', () => {
      const result = run({ viewP1: { item: held('leftovers') }, truthP1: { item: '', created: { ...truthMon(1, 1, []).created, item: 'leftovers' } } });
      expect(checks(result)).toEqual(['item']);
    });
    it('passes for a held item truth holds that it was created with', () => {
      const created = { ...truthMon(1, 1, []).created, item: 'leftovers' };
      expect(run({ viewP1: { item: held('leftovers') }, truthP1: { item: 'leftovers', created } })).toEqual([]);
    });
    it('fails an original item that is not the created one', () => {
      expect(checks(run({ viewP1: { item: held('leftovers') }, truthP1: { item: 'leftovers' } }))).toEqual(['item']);
      expect(run({ viewP1: { item: held('leftovers', false) }, truthP1: { item: 'leftovers' } })).toEqual([]);
    });
    it('a gone item fails when truth still holds that id, and passes when it does not', () => {
      const gone: TrackedPokemon['item'] = { state: 'gone', id: 'sitrusberry', original: false };
      expect(checks(run({ viewP2: { item: gone }, truthP2: { item: 'sitrusberry' } }))).toEqual(['item']);
      expect(run({ viewP2: { item: gone }, truthP2: { item: '' } })).toEqual([]);
    });
    it('a gone item with no id is not compared', () => {
      expect(run({ viewP2: { item: { state: 'gone', id: null, original: true } }, truthP2: { item: 'x' } })).toEqual([]);
    });
    it('held against the whole opposing team when it has an Illusion user', () => {
      const zoroark = benchTruth('Zoroark', { ability: 'illusion', baseAbility: 'illusion', item: 'choicescarf' });
      const view = { viewP2: { item: held('choicescarf', false) } };
      expect(run({ ...view, truthBench: { p2: [zoroark] } })).toEqual([]);
      expect(checks(run({ ...view, truthBench: { p2: [benchTruth('Zoroark')] } }))).toEqual(['item']);
    });
  });

  describe('ability', () => {
    it('fails when the truth ability is not the id', () => {
      expect(checks(run({ viewP2: { ability: { id: 'levitate', original: false } } }))).toEqual(['ability']);
    });
    it('fails an original ability that is not the created one', () => {
      expect(checks(run({ viewP1: { ability: { id: 'static', original: true } }, truthP1: { baseAbility: 'lightningrod', created: { ...truthMon(1, 1, []).created, ability: 'lightningrod' } } }))).toEqual(['ability']);
    });
    it('an original ability may be the one the forme gives, as after a Mega Evolution', () => {
      const created = { ...truthMon(1, 1, []).created, ability: 'blaze' };
      const view = { ability: { id: 'drought', original: true } };
      expect(run({ viewP1: view, truthP1: { created, ability: 'drought', baseAbility: 'drought' } })).toEqual([]);
      expect(checks(run({ viewP1: view, truthP1: { created, ability: 'drought', baseAbility: 'blaze' } }))).toEqual(['ability']);
    });
    it('passes for the truth ability, original and created', () => {
      expect(run({ viewP1: { ability: { id: 'static', original: true } } })).toEqual([]);
    });
    it('is not checked while the ability is not shown', () => {
      expect(run({ truthP1: { ability: 'levitate' } })).toEqual([]);
    });
  });

  describe('named exceptions found by the larger sample', () => {
    const zoroark = benchTruth('Zoroark', { ability: 'illusion', baseAbility: 'illusion', created: { ...truthMon(1, 1, []).created, teraType: 'Fighting' } });
    it('As One is shown as its two abilities', () => {
      const truthP2 = { ability: 'asoneglastrier', baseAbility: 'asoneglastrier' };
      expect(run({ viewP2: { ability: { id: 'unnerve', original: false } }, truthP2 })).toEqual([]);
      expect(checks(run({ viewP2: { ability: { id: 'unnerve', original: false } } }))).toEqual(['ability']);
    });
    it('the first forme the stream shows may hide Greninja-Bond, and a Minior core is shown by colour', () => {
      const history: TruthHistory = { ...EMPTY_TURN_HISTORY, firstSpecies: { p1: { Pikachu: 'Greninja-Bond' }, p2: { Pikachu: 'Minior-Meteor' } } };
      expect(run({ viewP1: { firstSpecies: 'Greninja' }, viewP2: { firstSpecies: 'Minior-Green' } }, 'p1', history)).toEqual([]);
      expect(checks(run({ viewP1: { firstSpecies: 'Greninja-Bond' } }, 'p1', history))).toEqual(['team']);
    });
    it('a Leppa Berry shown eaten exempts move uses', () => {
      const gone = { state: 'gone', id: 'leppaberry', original: true } as const;
      expect(run({ viewP2: { item: gone, moveUses: { thunderbolt: 3 } }, truthP2: { created: { ...truthMon(1, 1, []).created, item: 'leppaberry' } } })).toEqual([]);
    });
    it('an Illusion side on the own side too: a faint and a Tera type shown under the imitated name are the fainted user\'s', () => {
      const viewBench = { p1: [benchView('Eevee', { fainted: true, teraType: 'Fighting' })] };
      const truthBench = { p1: [{ ...zoroark, hp: 0, fainted: true }, benchTruth('Eevee')] };
      expect(run({ truthBench, viewBench })).toEqual([]);
    });
  });

  describe('an Illusion user on the side', () => {
    const user = (change: Partial<PokemonTruth> = {}): PokemonTruth =>
      benchTruth('Zoroark', { ability: 'illusion', baseAbility: 'illusion', created: { ...truthMon(1, 1, []).created, teraType: 'Fighting' }, ...change });
    const fainted = { hp: 0, fainted: true };
    const eeveeFainted = { p1: [benchView('Eevee', { fainted: true })] };

    it('(a) fails a tracked entry marked fainted while no Illusion user has fainted', () => {
      const result = run({ truthBench: { p1: [user(), benchTruth('Eevee')] }, viewBench: eeveeFainted });
      expect(checks(result)).toEqual(['counts', 'fainted']);
    });
    it('(b) passes that entry when an Illusion user has fainted', () => {
      expect(run({ truthBench: { p1: [user(fainted), benchTruth('Eevee')] }, viewBench: eeveeFainted })).toEqual([]);
    });
    it('does not pass an entry that truth says fainted and the tracker says alive', () => {
      const result = run({ truthBench: { p1: [user(fainted), benchTruth('Eevee', fainted)] }, viewBench: { p1: [benchView('Eevee')] } });
      expect(checks(result)).toEqual(['counts', 'fainted']);
    });
    it('(c) fails a missed Tera when no Illusion user has terastallized', () => {
      const truthBench = { p1: [user(), benchTruth('Eevee', { terastallized: 'Fire' })] };
      expect(checks(run({ truthBench, viewBench: { p1: [benchView('Eevee')] } }))).toEqual(['teraType']);
    });
    it('passes a Tera type that an Illusion user of the side has terastallized to', () => {
      const truthBench = { p1: [user({ terastallized: 'Fire' }), benchTruth('Eevee')] };
      expect(run({ truthBench, viewBench: { p1: [benchView('Eevee', { teraType: 'Fire' })] } })).toEqual([]);
    });
    it('(d) fails a tracked active that is not truth\'s active unless truth\'s active is an Illusion user', () => {
      const viewP1 = { name: 'Eevee', firstSpecies: 'Eevee', species: 'Eevee' };
      const bench = { p1: [user(), benchTruth('Eevee')] };
      const failing = run({ viewP1, truthBench: bench });
      expect(checks(failing)).toEqual(['team']);
      expect(failing?.[0]?.detail).toContain('active tracker Eevee truth Pikachu');
      const truthP1 = { name: 'Zoroark', species: 'Zoroark', ability: 'illusion', baseAbility: 'illusion' };
      expect(run({ viewP1, truthP1, truthBench: { p1: [benchTruth('Eevee')] } })).toEqual([]);
      expect(checks(run({ viewP1: { ...viewP1, name: 'Snorlax' }, truthP1, truthBench: { p1: [benchTruth('Eevee')] } }))).toContain('team');
    });
    it('(e) fails a faintedCount off by one when no Illusion user has fainted', () => {
      const { view, truth } = pair({ truthBench: { p1: [user()] }, viewBench: { p1: [benchView('Zoroark')] } });
      const p1 = { ...view.sides.p1, faintedCount: 1 };
      expect(checks(trackerMismatches({ ...view, sides: { ...view.sides, p1 } }, truth, 'p1'))).toEqual(['counts']);
    });
    it('allows the tracker one below truth per fainted Illusion user (the real Pokémon and its disguise share an entry), and no more, and never above', () => {
      const both = pair({ truthBench: { p1: [user(fainted), benchTruth('Eevee', fainted)] }, viewBench: eeveeFainted });
      expect(run({ truthBench: { p1: [user(fainted), benchTruth('Eevee', fainted)] }, viewBench: eeveeFainted })).toEqual([]);
      const lower = { ...both.view.sides.p1, faintedCount: 0 };
      expect(checks(trackerMismatches({ ...both.view, sides: { ...both.view.sides, p1: lower } }, both.truth, 'p1'))).toContain('counts');
      const above = pair({ truthBench: { p1: [user(fainted), benchTruth('Eevee')] }, viewBench: eeveeFainted });
      const higher = { ...above.view.sides.p1, faintedCount: 2 };
      expect(checks(trackerMismatches({ ...above.view, sides: { ...above.view.sides, p1: higher } }, above.truth, 'p1'))).toEqual(['counts']);
    });
  });

  describe('moveUses with a Leppa Berry', () => {
    const created = { ...truthMon(1, 1, []).created, item: 'leppaberry' };
    const eaten = { state: 'gone', id: 'leppaberry', original: true } as const;
    const held = { state: 'held', id: 'leppaberry', original: true } as const;
    it('passes a move 10 over the PP spent when the berry was eaten', () => {
      expect(run({ viewP2: { item: eaten, moveUses: { thunderbolt: 10 } }, truthP2: { created } })).toEqual([]);
    });
    it('fails a move 11 over, and 10 over spread across two moves plus one', () => {
      expect(checks(run({ viewP2: { item: eaten, moveUses: { thunderbolt: 11 } }, truthP2: { created } }))).toEqual(['moveUses']);
      expect(checks(run({ viewP2: { item: eaten, moveUses: { thunderbolt: 6, surf: 5 } }, truthP2: { created } }))).toEqual(['moveUses']);
    });
    it('fails one move over when the Leppa Berry is still held', () => {
      expect(checks(run({ viewP2: { item: held, moveUses: { thunderbolt: 1 } }, truthP2: { created, item: 'leppaberry' } }))).toEqual(['moveUses']);
    });
    it('holds a Pokémon whose berry was not Leppa to the PP spent', () => {
      const gone = { state: 'gone', id: 'leppaberry', original: false } as const;
      expect(checks(run({ viewP2: { item: gone, moveUses: { thunderbolt: 1 } }, truthP2: { item: '' } }))).toEqual(['moveUses']);
    });
  });

  describe('first formes and the history', () => {
    it('skips a Pokémon the history has no species for (Imposter on a lead, transformed when the history was taken)', () => {
      const history: TruthHistory = { ...EMPTY_TURN_HISTORY, firstSpecies: { p1: { Pikachu: 'Pikachu' }, p2: {} } };
      expect(run({ viewP2: { firstSpecies: 'Ditto' } }, 'p1', history)).toEqual([]);
      expect(checks(run({ viewP2: { firstSpecies: 'Ditto' } }, 'p1', { ...EMPTY_TURN_HISTORY, firstSpecies: { p1: { Pikachu: 'Pikachu' }, p2: { Pikachu: 'Raichu' } } }))).toEqual(['team']);
    });
    it('Rockruff-Dusk is shown as Rockruff on the first line', () => {
      const history: TruthHistory = { ...EMPTY_TURN_HISTORY, firstSpecies: { p1: { Pikachu: 'Pikachu' }, p2: { Pikachu: 'Rockruff-Dusk' } } };
      expect(run({ viewP2: { firstSpecies: 'Rockruff' } }, 'p1', history)).toEqual([]);
      expect(checks(run({ viewP2: { firstSpecies: 'Lycanroc' } }, 'p1', history))).toEqual(['team']);
    });
    it('Terapagos-Terastal is shown as Terapagos on the first line', () => {
      const history: TruthHistory = { ...EMPTY_TURN_HISTORY, firstSpecies: { p1: { Pikachu: 'Pikachu' }, p2: { Pikachu: 'Terapagos-Terastal' } } };
      expect(run({ viewP2: { firstSpecies: 'Terapagos' } }, 'p1', history)).toEqual([]);
      expect(checks(run({ viewP2: { firstSpecies: 'Terapagos-Stellar' } }, 'p1', history))).toEqual(['team']);
    });
  });

  describe('teraUsed', () => {
    it('passes when a side whose Tera user fainted (no terastallized, canTerastallize null) is tracked as used', () => {
      const gone: Partial<PokemonTruth> = {
        terastallized: null,
        canTerastallize: null,
        created: { ...truthMon(1, 1, []).created, teraType: 'Fire' },
      };
      expect(run({ truthP2: gone, viewTeraUsed: { p2: true } })).toEqual([]);
    });
    it('fails on a planted wrong value, either way round', () => {
      expect(checks(run({ viewTeraUsed: { p2: true } }))).toEqual(['teraUsed']);
      expect(checks(run({ truthP1: { terastallized: 'Fire' }, viewP1: { teraType: 'Fire' }, viewTeraUsed: { p1: false } }))).toEqual(['teraUsed']);
    });
  });

  describe('teraType', () => {
    it('fails when the tracker has a type the truth does not', () => {
      expect(checks(run({ viewP2: { teraType: 'Water' } }))).toEqual(['teraType']);
    });
    it('fails when the truth has terastallized and the tracker has not', () => {
      expect(checks(run({ truthP1: { terastallized: 'Fire' } }))).toEqual(['teraType']);
    });
    it('passes for the same type', () => {
      expect(run({ viewP1: { teraType: 'Fire' }, truthP1: { terastallized: 'Fire' } })).toEqual([]);
    });
  });

  describe('moveUses', () => {
    // The set lists thunderbolt and surf, and one PP of thunderbolt is spent.
    const SPENT = [
      { id: 'thunderbolt', pp: 9, maxPp: 10 },
      { id: 'surf', pp: 10, maxPp: 10 },
    ];
    it('fails a count above the PP spent', () => {
      const truthP2 = { moves: SPENT };
      expect(checks(run({ viewP2: { moveUses: { thunderbolt: 2 } }, truthP2 }))).toEqual(['moveUses']);
    });
    it('passes a count at the PP spent', () => {
      const truthP2 = { moves: SPENT };
      expect(run({ viewP2: { moveUses: { thunderbolt: 1 } }, truthP2 })).toEqual([]);
    });
    it('is not held against a transformed Pokémon or one with Mimic', () => {
      expect(run({ viewP2: { moveUses: { thunderbolt: 3 } }, truthP2: { transformed: true } })).toEqual([]);
      expect(run({ viewP2: { moveUses: { thunderbolt: 3 } }, truthP2: MIMICKED })).toEqual([]);
    });
    const MIMIC_SET = { created: { ...truthMon(1, 1, []).created, moves: ['mimic', 'thunderbolt'] } };
    it('does not hold a move in neither the slots nor the set for a Pokémon whose set lists Mimic (copied before a switch-out)', () => {
      const truthP2 = { ...MIMIC_SET, moves: [{ id: 'mimic', pp: 16, maxPp: 16 }, { id: 'thunderbolt', pp: 10, maxPp: 10 }] };
      expect(run({ viewP2: { moveUses: { earthquake: 2 } }, truthP2 })).toEqual([]);
    });
    it('holds a Pokémon without Mimic to a move that is in neither its slots nor its set', () => {
      expect(checks(run({ viewP2: { moveUses: { earthquake: 2 } } }))).toEqual(['moveUses']);
      expect(checks(run({ viewP2: { moveUses: { thunderbolt: 2 } } }))).toEqual(['moveUses']);
    });
    it('still checks a Pokémon without Mimic or Transform whose slot ids differ from its set', () => {
      const truthP2 = { moves: [{ id: 'thunderbolt', pp: 10, maxPp: 10 }, { id: 'surf', pp: 10, maxPp: 10 }] };
      expect(checks(run({ viewP2: { moveUses: { thunderbolt: 1 } }, truthP2: { ...truthP2, created: { ...truthMon(1, 1, []).created, moves: ['thunderbolt', 'tackle'] } } }))).toEqual(['moveUses']);
    });
    it('adds up the spent PP of the whole opposing team when it has an Illusion user', () => {
      const zoroark = benchTruth('Zoroark', {
        ability: 'illusion',
        baseAbility: 'illusion',
        created: { ...truthMon(1, 1, []).created, moves: ['thunderbolt'] },
        moves: [{ id: 'thunderbolt', pp: 9, maxPp: 10 }],
      });
      const truthP2 = { moves: SPENT };
      expect(run({ viewP2: { moveUses: { thunderbolt: 2 } }, truthP2, truthBench: { p2: [zoroark] } })).toEqual([]);
      expect(checks(run({ viewP2: { moveUses: { thunderbolt: 3 } }, truthP2, truthBench: { p2: [zoroark] } }))).toEqual(['moveUses']);
    });
  });

  it('reports two unrelated differences in TRACKER_CHECKS order', () => {
    expect(checks(run({ viewP1: { hp: 1 }, truthWeather: 'hail' }))).toEqual(['ownHp', 'weather']);
  });
});

/** A history in which both actives (named Pikachu) came in at turn 0 and nothing else began. */
const hist = (change: Partial<TurnHistory> = {}): TruthHistory => ({
  firstSpecies: { p1: { Pikachu: 'Pikachu' }, p2: { Pikachu: 'Pikachu' } },
  entered: { p1: { Pikachu: 0 }, p2: { Pikachu: 0 } },
  statusBegan: { p1: {}, p2: {} },
  effectsBegan: { p1: {}, p2: {} },
  conditionsBegan: { p1: {}, p2: {} },
  fieldBegan: {},
  ...change,
});
const NONE: TurnHistory = {
  entered: { p1: {}, p2: {} },
  statusBegan: { p1: {}, p2: {} },
  effectsBegan: { p1: {}, p2: {} },
  conditionsBegan: { p1: {}, p2: {} },
  fieldBegan: {},
};

/** A matching pair with the turn values a game would give, changed by `edit`; returns the checks that fail. */
function turnRun(
  edit: (p: { view: TrackedBattle; truth: BattleTruth }) => { view: TrackedBattle; truth: BattleTruth },
  history: TruthHistory = hist(),
  base: Overrides = { viewP1: { enteredTurn: 0 }, viewP2: { enteredTurn: 0 } },
): string[] | undefined {
  const { view, truth } = edit(pair(base));
  return checks(trackerMismatches(view, truth, 'p1', history));
}
const withP1 = (
  { view, truth }: { view: TrackedBattle; truth: BattleTruth },
  tracked: Partial<TrackedPokemon>,
  actual: Partial<PokemonTruth>,
): { view: TrackedBattle; truth: BattleTruth } => ({
  view: { ...view, sides: { ...view.sides, p1: { ...view.sides.p1, active: { ...view.sides.p1.active!, ...tracked }, team: [{ ...view.sides.p1.active!, ...tracked }] } } },
  truth: { ...truth, sides: { ...truth.sides, p1: { ...truth.sides.p1, active: { ...truth.sides.p1.active!, ...actual }, team: [{ ...truth.sides.p1.active!, ...actual }] } } },
});

describe('the turn checks', () => {
  it('pass with no history only where they need none, and a matching pair with a full history is empty', () => {
    expect(turnRun((p) => p)).toEqual([]);
    expect(checks(run())).toEqual([]);
  });

  describe('entered', () => {
    it('passes when the active came in on the turn the history says', () => {
      expect(turnRun((p) => withP1(p, { enteredTurn: 4 }, {}), hist({ entered: { p1: { Pikachu: 4 }, p2: { Pikachu: 0 } } }))).toEqual([]);
    });
    it('fails when it differs, or the tracker has none', () => {
      expect(turnRun((p) => withP1(p, { enteredTurn: 3 }, {}))).toEqual(['entered']);
      expect(turnRun((p) => withP1(p, { enteredTurn: null }, {}))).toEqual(['entered']);
    });
    it('is held to the real Pokémon of an Illusion side, not to the disguise name', () => {
      const entered = { p1: { Zoroark: 5 }, p2: { Pikachu: 0 } };
      const zoroark: Partial<PokemonTruth> = { name: 'Zoroark', baseAbility: 'illusion' };
      expect(turnRun((p) => withP1(p, { enteredTurn: 5 }, zoroark), hist({ entered }))).not.toContain('entered');
      expect(turnRun((p) => withP1(p, { enteredTurn: 0 }, zoroark), hist({ entered }))).toContain('entered');
    });
  });

  describe('statusBegan', () => {
    const asleep = { status: 'slp' as const };
    it('passes for a sleeper whose turn is the history', () => {
      const h = hist({ statusBegan: { p1: { Pikachu: 2 }, p2: {} } });
      expect(turnRun((p) => withP1(p, { ...asleep, statusBegan: 2 }, asleep), h)).toEqual([]);
    });
    it('fails for a sleeper with another turn, and for a turn on a Pokémon not asleep', () => {
      const h = hist({ statusBegan: { p1: { Pikachu: 2 }, p2: {} } });
      expect(turnRun((p) => withP1(p, { ...asleep, statusBegan: 1 }, asleep), h)).toEqual(['statusBegan']);
      expect(turnRun((p) => withP1(p, { statusBegan: 2 }, {}), h)).toEqual(['statusBegan']);
    });
  });

  describe('effects', () => {
    const encore = { id: 'encore', began: 2, move: 'tackle' };
    const truthEncore = { volatiles: { encore: { duration: 2, move: 'tackle' } } };
    const h = hist({ effectsBegan: { p1: { encore: 2 }, p2: {} } });
    it('passes for an effect in the truth under its mapped id with the move and turn', () => {
      expect(turnRun((p) => withP1(p, { effects: [encore] }, truthEncore), h)).toEqual([]);
    });
    it('fails for a missing volatile, another move or another turn', () => {
      expect(turnRun((p) => withP1(p, { effects: [encore] }, {}), h)).toEqual(['effects']);
      expect(turnRun((p) => withP1(p, { effects: [{ ...encore, move: 'surf' }] }, truthEncore), h)).toEqual(['effects']);
      expect(turnRun((p) => withP1(p, { effects: [{ ...encore, began: 1 }] }, truthEncore), h)).toEqual(['effects']);
    });
    it('fails for an effect with no row in the id table', () => {
      expect(EFFECT_IDS).not.toHaveProperty('madeupeffect');
      expect(turnRun((p) => withP1(p, { effects: [{ id: 'madeupeffect', began: 0, move: null }] }, {}))).toEqual(['effects']);
    });
    it('does not compare an effect whose row is null, and does not let a prototype name supply a row', () => {
      expect(EFFECT_IDS['typechange']).toBeNull();
      expect(turnRun((p) => withP1(p, { effects: [{ id: 'typechange', began: 0, move: null }] }, {}))).toEqual([]);
      expect(turnRun((p) => withP1(p, { effects: [{ id: 'constructor', began: 0, move: null }] }, {}))).toEqual(['effects']);
    });
    it('compares a partial trap with the move the simulator keeps as its source', () => {
      const trapped = { volatiles: { partiallytrapped: { duration: 4, source: 'wrap' } } };
      const hTrap = hist({ effectsBegan: { p1: { partiallytrapped: 2 }, p2: {} } });
      const tracked = { id: 'wrap', began: 2, move: null };
      expect(turnRun((p) => withP1(p, { effects: [tracked] }, trapped), hTrap)).toEqual([]);
      const wrong = turnRun((p) => withP1(p, { effects: [{ ...tracked, id: 'firespin' }] }, trapped), hTrap);
      expect(wrong).toEqual(['effects']);
      const { view, truth } = withP1(pair({ viewP1: { enteredTurn: 0 }, viewP2: { enteredTurn: 0 } }), { effects: [{ ...tracked, id: 'firespin' }] }, trapped);
      const detail = trackerMismatches(view, truth, 'p1', hTrap)?.[0]?.detail;
      expect(detail).toContain('firespin source tracker firespin truth wrap');
    });
    it('does not compare the source when the tracked id is the shared volatile itself', () => {
      const trapped = { volatiles: { partiallytrapped: { duration: 4, source: 'wrap' } } };
      const hTrap = hist({ effectsBegan: { p1: { partiallytrapped: 2 }, p2: {} } });
      expect(turnRun((p) => withP1(p, { effects: [{ id: 'partiallytrapped', began: 2, move: null }] }, trapped), hTrap)).toEqual([]);
    });
    it('fails when the truth holds a volatile a row targets and the tracker shows none under that row, and passes when it does', () => {
      const trapped = { volatiles: { partiallytrapped: { duration: 4, source: 'wrap' } } };
      const hTrap = hist({ effectsBegan: { p1: { partiallytrapped: 2 }, p2: {} } });
      expect(turnRun((p) => withP1(p, { effects: [] }, trapped), hTrap)).toEqual(['effects']);
      expect(turnRun((p) => withP1(p, { effects: [{ id: 'wrap', began: 2, move: null }] }, trapped), hTrap)).toEqual([]);
      // Another tracked effect that the forward check passes: only the reverse direction can fail this.
      const both = { volatiles: { ...truthEncore.volatiles, ...trapped.volatiles } };
      const hBoth = hist({ effectsBegan: { p1: { encore: 2, partiallytrapped: 2 }, p2: {} } });
      expect(turnRun((p) => withP1(p, { effects: [encore] }, both), hBoth)).toEqual(['effects']);
      expect(turnRun((p) => withP1(p, { effects: [encore, { id: 'wrap', began: 2, move: null }] }, both), hBoth)).toEqual([]);
    });
    it('accepts a tracked protect for any protecting move\'s volatile, and fails one the tracker lacks', () => {
      const shield = { id: 'protect', began: 2, move: null };
      const hShield = hist({ effectsBegan: { p1: { spikyshield: 2 }, p2: {} } });
      const truthShield = { volatiles: { spikyshield: {} } };
      expect(turnRun((p) => withP1(p, { effects: [shield] }, truthShield), hShield)).toEqual([]);
      expect(turnRun((p) => withP1(p, { effects: [] }, truthShield), hShield)).toEqual(['effects']);
      expect(turnRun((p) => withP1(p, { effects: [shield] }, {}), hShield)).toEqual(['effects']);
      // A truth volatile no row targets is not compared.
      expect(turnRun((p) => withP1(p, { effects: [] }, { volatiles: { somethingelse: {} } }))).toEqual([]);
    });
    it('maps the ids the survey measured as identical to themselves', () => {
      for (const id of ['taunt', 'substitute', 'leechseed', 'encore', 'disable', 'confusion', 'healblock', 'yawn', 'magnetrise', 'charge', 'throatchop', 'flashfire', 'protosynthesis', 'quarkdrive', 'noretreat', 'glaiverush', 'mustrecharge']) {
        expect(EFFECT_IDS[id]).toBe(id);
      }
    });
  });

  describe('conditionStates', () => {
    const withCondition = (
      { view, truth }: { view: TrackedBattle; truth: BattleTruth },
      state: { id: string; layers: number; began: number } | null,
      actual: EffectsTruth,
    ): { view: TrackedBattle; truth: BattleTruth } => {
      const p2 = view.sides.p2;
      return {
        view: { ...view, sides: { ...view.sides, p2: { ...p2, conditions: state ? [state.id] : [], conditionStates: state ? [state] : [] } } },
        truth: { ...truth, sides: { ...truth.sides, p2: { ...truth.sides.p2, conditions: actual } } },
      };
    };
    const h = hist({ conditionsBegan: { p1: {}, p2: { spikes: 2 } } });
    it('passes for the same ids, layers and turn', () => {
      expect(turnRun((p) => withCondition(p, { id: 'spikes', layers: 2, began: 2 }, { spikes: { layers: 2 } }), h)).toEqual([]);
      expect(turnRun((p) => withCondition(p, { id: 'reflect', layers: 1, began: 2 }, { reflect: { duration: 3 } }), hist({ conditionsBegan: { p1: {}, p2: { reflect: 2 } } }))).toEqual([]);
    });
    it('fails for other ids, layers or turn', () => {
      expect(turnRun((p) => withCondition(p, null, { reflect: {} }), h)).toEqual(['conditionStates']);
      expect(turnRun((p) => withCondition(p, { id: 'spikes', layers: 1, began: 2 }, { spikes: { layers: 2 } }), h)).toEqual(['conditionStates']);
      expect(turnRun((p) => withCondition(p, { id: 'spikes', layers: 2, began: 1 }, { spikes: { layers: 2 } }), h)).toEqual(['conditionStates']);
    });
  });

  describe('terrain, fieldEffects and weatherBegan', () => {
    const field = (
      { view, truth }: { view: TrackedBattle; truth: BattleTruth },
      viewPart: Partial<TrackedBattle>,
      truthPart: Partial<BattleTruth>,
    ): { view: TrackedBattle; truth: BattleTruth } => ({ view: { ...view, ...viewPart }, truth: { ...truth, ...truthPart } });
    it('terrain passes on the same id and turn, and fails on either differing', () => {
      const h = hist({ fieldBegan: { electricterrain: 2 } });
      const truthPart = { terrain: { id: 'electricterrain', duration: 3 } };
      expect(turnRun((p) => field(p, { terrain: { id: 'electricterrain', began: 2 } }, truthPart), h)).toEqual([]);
      expect(turnRun((p) => field(p, { terrain: { id: 'grassyterrain', began: 2 } }, truthPart), h)).toEqual(['terrain']);
      expect(turnRun((p) => field(p, { terrain: { id: 'electricterrain', began: 1 } }, truthPart), h)).toEqual(['terrain']);
      expect(turnRun((p) => field(p, { terrain: null }, truthPart), h)).toEqual(['terrain']);
    });
    it('fieldEffects passes on the same ids and turns, and fails on a missing id or another turn', () => {
      const h = hist({ fieldBegan: { trickroom: 2 } });
      const truthPart = { field: { trickroom: { duration: 3 } } };
      expect(turnRun((p) => field(p, { fieldEffects: [{ id: 'trickroom', began: 2 }] }, truthPart), h)).toEqual([]);
      expect(turnRun((p) => field(p, { fieldEffects: [] }, truthPart), h)).toEqual(['fieldEffects']);
      expect(turnRun((p) => field(p, { fieldEffects: [{ id: 'trickroom', began: 0 }] }, truthPart), h)).toEqual(['fieldEffects']);
    });
    it('weatherBegan passes on the history turn or when both are absent, and fails otherwise', () => {
      const h = hist({ fieldBegan: { sunnyday: 2 } });
      const sun = { weather: { id: 'sunnyday', duration: 4 } };
      expect(turnRun((p) => field(p, { weather: 'sunnyday', weatherBegan: 2 }, sun), h)).toEqual([]);
      expect(turnRun((p) => field(p, { weather: 'sunnyday', weatherBegan: 1 }, sun), h)).toEqual(['weatherBegan']);
      expect(turnRun((p) => field(p, { weather: null, weatherBegan: 2 }, {}), h)).toContain('weatherBegan');
    });
  });
});

describe('extendTurnHistory', () => {
  const point = (turn: number, p1: Partial<PokemonTruth>, extra: Partial<BattleTruth> = {}, p1Conditions: EffectsTruth = {}): HistoryPoint => {
    // Both actives have switched in once unless `p1` says otherwise.
    const { truth } = pair({ truthP1: { switchIns: 1, ...p1 }, truthP2: { switchIns: 1 }, truthConditions: { p1: p1Conditions } });
    return { turn, truth: { ...truth, ...extra } };
  };
  it('dates a Pokémon that left and came in again inside one gap to the turn of the point before', () => {
    const a = point(4, {});
    const first = extendTurnHistory(NONE, null, a);
    const kept = extendTurnHistory(first, a, point(5, {}));
    expect(kept.entered.p1).toEqual({ Pikachu: 0 });
    // Same Pokémon at both points, but it came in during turn 5 and has been through one end of turn.
    const h = extendTurnHistory(kept, point(5, {}), point(6, { switchIns: 2 }));
    expect(h.entered.p1).toEqual({ Pikachu: 5 });
    expect(h.entered.p2).toEqual({ Pikachu: 0 });
  });
  it('dates a re-entry from a first switch-in (a lead switched out and dragged back in during turn 1)', () => {
    const a = point(1, { switchIns: 1 });
    const first = extendTurnHistory(NONE, null, a);
    const h = extendTurnHistory(first, a, point(2, { switchIns: 3 }));
    expect(h.entered.p1).toEqual({ Pikachu: 1 });
    expect(h.entered.p2).toEqual({ Pikachu: 0 });
  });
  it('dates a re-entry across a gap of more than one turn to the turn of the point before', () => {
    const a = point(2, {});
    const first = extendTurnHistory(NONE, null, a);
    const h = extendTurnHistory(first, a, point(5, { switchIns: 2 }));
    expect(h.entered.p1).toEqual({ Pikachu: 2 });
    const same = extendTurnHistory(first, a, point(5, {}));
    expect(same.entered.p1).toEqual({ Pikachu: 0 });
  });
  it('gives 0 to everything present at the first point', () => {
    const now = point(1, { volatiles: { taunt: { duration: 3 } }, status: 'slp' }, { weather: { id: 'sunnyday' }, field: { trickroom: {} } }, { reflect: {} });
    const h = extendTurnHistory(NONE, null, now);
    expect(h.entered).toEqual({ p1: { Pikachu: 0 }, p2: { Pikachu: 0 } });
    expect(h.statusBegan.p1).toEqual({ Pikachu: 0 });
    expect(h.effectsBegan.p1).toEqual({ taunt: 0 });
    expect(h.conditionsBegan.p1).toEqual({ reflect: 0 });
    expect(h.fieldBegan).toEqual({ sunnyday: 0, trickroom: 0 });
  });
  it('dates what is new to the turn of the point before and keeps what was there', () => {
    const before = point(2, {}, { weather: { id: 'sunnyday', duration: 3 } }, { reflect: { duration: 4 } });
    const first = extendTurnHistory(NONE, null, before);
    const now = point(3, { volatiles: { taunt: { duration: 3 } }, status: 'tox' }, { weather: { id: 'sunnyday', duration: 2 } }, { reflect: { duration: 3 }, spikes: { layers: 1 } });
    const h = extendTurnHistory(first, before, now);
    expect(h.effectsBegan.p1).toEqual({ taunt: 2 });
    expect(h.statusBegan.p1).toEqual({ Pikachu: 2 });
    expect(h.conditionsBegan.p1).toEqual({ reflect: 0, spikes: 2 });
    expect(h.fieldBegan).toEqual({ sunnyday: 0 });
    expect(h.entered.p1).toEqual({ Pikachu: 0 });
  });
  it('restarts an effect whose duration grew, but not a condition whose layers grew, and drops what ended', () => {
    const a = point(2, { volatiles: { taunt: { duration: 1 } } }, { terrain: { id: 'grassyterrain', duration: 1 } }, { spikes: { layers: 1 } });
    const first = extendTurnHistory(NONE, null, a);
    const b = point(3, { volatiles: { taunt: { duration: 3 } } }, { terrain: { id: 'grassyterrain', duration: 5 } }, { spikes: { layers: 2 } });
    const h = extendTurnHistory(first, a, b);
    expect(h.effectsBegan.p1).toEqual({ taunt: 2 });
    expect(h.fieldBegan).toEqual({ grassyterrain: 2 });
    expect(h.conditionsBegan.p1).toEqual({ spikes: 0 });
    const gone = extendTurnHistory(h, b, point(4, {}, {}));
    expect(gone.effectsBegan.p1).toEqual({});
    expect(gone.fieldBegan).toEqual({});
    expect(gone.conditionsBegan.p1).toEqual({});
  });
  it('dates a new active to the turn before, and a status that stopped is dropped', () => {
    const a = point(2, { status: 'slp' });
    const first = extendTurnHistory(NONE, null, a);
    const b = point(3, { name: 'Raichu', volatiles: { taunt: {} } });
    const h = extendTurnHistory(first, a, b);
    expect(h.entered.p1).toEqual({ Pikachu: 0, Raichu: 2 });
    expect(h.effectsBegan.p1).toEqual({ taunt: 2 });
    expect(h.statusBegan.p1).toEqual({});
  });

  it('dates a replacement after a faint to the turn of the point where the faint was seen', () => {
    const start = extendTurnHistory(NONE, null, point(4, {}));
    const fainted = point(4, { hp: 0, fainted: true });
    const mid = extendTurnHistory(start, point(4, {}), fainted);
    expect(mid.entered.p1).toEqual({ Pikachu: 0 });
    const h = extendTurnHistory(mid, fainted, point(5, { name: 'Raichu' }));
    expect(h.entered.p1).toEqual({ Pikachu: 0, Raichu: 4 });
  });
  it('dates the arrival after a forced switch (U-turn) to the turn of the switch request, once', () => {
    const a = point(3, {});
    const first = extendTurnHistory(NONE, null, a);
    const request = point(3, {});
    const h1 = extendTurnHistory(first, a, request);
    expect(h1.entered.p1).toEqual({ Pikachu: 0 });
    const h2 = extendTurnHistory(h1, request, point(4, { name: 'Raichu' }));
    expect(h2.entered.p1).toEqual({ Pikachu: 0, Raichu: 3 });
    const h3 = extendTurnHistory(h2, point(4, { name: 'Raichu' }), point(5, { name: 'Raichu' }));
    expect(h3.entered.p1).toEqual({ Pikachu: 0, Raichu: 3 });
  });
  it('restarts an effect, a side condition and a status when the simulator numbers them anew, and not when the number is the same', () => {
    const a = point(2, { volatiles: { substitute: { order: 5 } }, status: 'slp', statusOrder: 6 }, {}, { stealthrock: { order: 7 } });
    const first = extendTurnHistory(NONE, null, a);
    const same = point(3, { volatiles: { substitute: { order: 5 } }, status: 'slp', statusOrder: 6 }, {}, { stealthrock: { order: 7 } });
    const kept = extendTurnHistory(first, a, same);
    expect(kept.effectsBegan.p1).toEqual({ substitute: 0 });
    expect(kept.statusBegan.p1).toEqual({ Pikachu: 0 });
    expect(kept.conditionsBegan.p1).toEqual({ stealthrock: 0 });
    const again = point(4, { volatiles: { substitute: { order: 9 } }, status: 'slp', statusOrder: 10 }, {}, { stealthrock: { order: 11 } });
    const h = extendTurnHistory(kept, same, again);
    expect(h.effectsBegan.p1).toEqual({ substitute: 3 });
    expect(h.statusBegan.p1).toEqual({ Pikachu: 3 });
    expect(h.conditionsBegan.p1).toEqual({ stealthrock: 3 });
  });
  it('keeps the date of a condition Court Change moved to the other side, by its number', () => {
    const withP2 = (turn: number, p1: EffectsTruth, p2: EffectsTruth): HistoryPoint => ({
      turn,
      truth: pair({ truthConditions: { p1, p2 } }).truth,
    });
    const one = withP2(2, {}, { stealthrock: { order: 4 } });
    const first = extendTurnHistory(NONE, null, one);
    const two = withP2(3, {}, { stealthrock: { order: 4 } });
    const kept = extendTurnHistory(first, one, two);
    const moved = withP2(4, { stealthrock: { order: 4 } }, {});
    const h = extendTurnHistory(kept, two, moved);
    expect(h.conditionsBegan.p1).toEqual({ stealthrock: 0 });
    const fresh = extendTurnHistory(kept, two, withP2(4, { stealthrock: { order: 8 } }, {}));
    expect(fresh.conditionsBegan.p1).toEqual({ stealthrock: 3 });
  });
  it('keeps the dates when Court Change swaps a condition both sides hold, with Spikes layers too', () => {
    const at = (turn: number, p1: EffectsTruth, p2: EffectsTruth): HistoryPoint => ({
      turn,
      truth: pair({ truthConditions: { p1, p2 } }).truth,
    });
    const a = at(1, { stealthrock: { order: 4 }, spikes: { layers: 2, order: 5 } }, {});
    const h0 = extendTurnHistory(NONE, null, a);
    const b = at(3, { stealthrock: { order: 4 }, spikes: { layers: 2, order: 5 } }, { stealthrock: { order: 9 } });
    const h1 = extendTurnHistory(h0, a, b);
    expect(h1.conditionsBegan.p2).toEqual({ stealthrock: 1 });
    const c = at(4, { stealthrock: { order: 9 } }, { stealthrock: { order: 4 }, spikes: { layers: 2, order: 5 } });
    const h2 = extendTurnHistory(h1, b, c);
    expect(h2.conditionsBegan.p1).toEqual({ stealthrock: 1 });
    expect(h2.conditionsBegan.p2).toEqual({ stealthrock: 0, spikes: 0 });
  });
  it('dates an effect passed by Baton Pass to the switch turn (a known limitation: the pass leaves no marker)', () => {
    const a = point(2, { volatiles: { substitute: { order: 5 } } });
    const h0 = extendTurnHistory(NONE, null, a);
    const passed = point(3, { name: 'Raichu', volatiles: { substitute: { order: 8 } } });
    expect(extendTurnHistory(h0, a, passed).effectsBegan.p1).toEqual({ substitute: 2 });
  });
});
