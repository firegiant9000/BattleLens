import { describe, expect, it } from 'vitest';
import { AdapterError, SimulatorError } from '@battlelens/core';
import type { SideId } from '@battlelens/core';
import type { PlayerView } from '@battlelens/player-view';
import { REBUILD_EFFECTS, moveInfo, rebuild, requestOf, speciesInfo } from '@battlelens/sim-adapter';
import { EFFECT_IDS as TESTKIT_EFFECT_IDS, seed4, tierSize } from '@battlelens/testkit';
import { EFFECT_IDS, describeView } from '../src/describe.js';
import { FORMAT, play, teamsOf } from './played.js';
import type { Position } from './played.js';

const SEED = seed4(77);
type TrackedSide = PlayerView['tracked']['sides'][SideId];
type TrackedPokemon = TrackedSide['team'][number];

const positions = play(tierSize({ smoke: 3, full: 12 }), tierSize({ smoke: 30, full: 60 }));
const moves = positions.filter((p) => p.view.requestKind === 'move');
const first = moves[0] as Position;
const other = (side: SideId): SideId => (side === 'p1' ? 'p2' : 'p1');

function withSide(view: PlayerView, side: SideId, change: (s: TrackedSide) => TrackedSide): PlayerView {
  return { ...view, tracked: { ...view.tracked, sides: { ...view.tracked.sides, [side]: change(view.tracked.sides[side]) } } };
}

function withPokemon(side: TrackedSide, index: number, change: (p: TrackedPokemon) => TrackedPokemon): TrackedSide {
  return { ...side, team: side.team.map((p, i) => (i === index ? change(p) : p)) };
}

function throwsPosition(run: () => unknown, message?: RegExp): void {
  let thrown: unknown;
  try {
    run();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(AdapterError);
  expect((thrown as AdapterError).reason).toBe('position-exception');
  if (message !== undefined) expect((thrown as AdapterError).message).toMatch(message);
}

describe('describeView', () => {
  it('describes the looking side from its request and the opposing side from the sets and the tracked view', () => {
    expect(moves.length).toBeGreaterThan(10);
    for (const { view, sets } of moves) {
      const description = describeView(view, sets, SEED);
      const foe = view.tracked.sides[other(view.side)];
      expect(description.lookingSide).toBe(view.side);
      expect(description.turn).toBe(view.turn);
      expect(description.format).toBe(view.format);
      expect(description.looking.team.map((p) => p.name)).toEqual(view.team.map((p) => p.name));
      expect(description.looking.team.map((p) => p.active)).toEqual(view.team.map((p) => p.active));
      description.looking.team.forEach((p, i) => {
        const own = view.team[i]!;
        expect(p.stats).toEqual(own.stats);
        expect(p.hp.numerator).toBe(own.hp);
        expect(p.item).toBe(own.item);
        expect(p.moves.map((m) => m.id)).toEqual(own.moves.map((m) => m.id));
        expect('exact' in p).toBe(false);
      });
      expect(description.opposing.team.map((p) => p.name)).toEqual(foe.team.map((p) => p.name));
      description.opposing.team.forEach((p, i) => {
        expect(p.set).toBe(sets[i]);
        // A benched Regenerator holder is shown healed (its own test below), so it is left out here.
        const theirs = foe.team[i]!;
        const healed = p.ability === 'regenerator' && !p.active && !p.fainted && theirs.hp < theirs.maxHp;
        if (!healed) expect(p.hp).toEqual({ numerator: theirs.hp, denominator: theirs.maxHp });
        expect(p.lastItem).toBe(foe.team[i]!.lastItem);
        expect(p.ateBerry).toBe(foe.team[i]!.ateBerry);
        expect(p.transformedInto).toBe(foe.team[i]!.transformedInto);
        expect(p.active).toBe(foe.activeIndex === i);
        expect(p.appeared).toBe(true);
        expect('exact' in p).toBe(false);
        expect('exactState' in p).toBe(false);
      });
      expect(description.opposing.left).toBe(foe.size - foe.faintedCount);
    }
  });

  it('opposing Pokémon that have not appeared are not in it, and left counts them', () => {
    const turnOne = moves.find((p) => p.view.tracked.sides[other(p.view.side)].team.length === 1) as Position;
    expect(turnOne).toBeDefined();
    const description = describeView(turnOne.view, turnOne.sets, SEED);
    expect(description.opposing.team).toHaveLength(1);
    expect(description.opposing.left).toBe(6);
    // Its own bench Pokémon the stream has not shown are described too, as not appeared.
    const own = turnOne.view.tracked.sides[turnOne.view.side];
    expect(own.team.length).toBeLessThan(turnOne.view.team.length);
    const unseen = description.looking.team.filter((p) => !p.active);
    expect(unseen.length).toBeGreaterThan(0);
    for (const p of unseen.filter((u) => !own.team.some((t) => t.name === u.name))) {
      expect(p.appeared).toBe(false);
      expect(p.enteredTurn).toBeNull();
      expect(p.boosts).toEqual({ atk: 0, def: 0, spa: 0, spd: 0, spe: 0, accuracy: 0, evasion: 0 });
    }
  });

  it('an item the view shows gone is no item, whatever the set says', () => {
    const { view, sets } = first;
    const foe = other(view.side);
    const gone = withSide(view, foe, (s) => withPokemon(s, 0, (p) => ({ ...p, item: { state: 'gone', id: null, original: true } })));
    expect(describeView(gone, sets, SEED).opposing.team[0]!.item).toBe('');
    const held = withSide(view, foe, (s) => withPokemon(s, 0, (p) => ({ ...p, item: { state: 'held', id: 'leftovers', original: true } })));
    expect(describeView(held, sets, SEED).opposing.team[0]!.item).toBe('leftovers');
    const unseen = withSide(view, foe, (s) => withPokemon(s, 0, (p) => ({ ...p, item: { state: 'unseen' } })));
    expect(describeView(unseen, sets, SEED).opposing.team[0]!.item).toBe(sets[0]!.item);
  });

  it('a benched, hurt opposing Regenerator holder is described healed by a third, an active or fainted or full one is not', () => {
    const found = moves.find((p) => {
      const foe = p.view.tracked.sides[other(p.view.side)];
      return foe.team.some((_, i) => foe.activeIndex !== i);
    }) as Position;
    expect(found).toBeDefined();
    const { view, sets } = found;
    const foeId = other(view.side);
    const foe = view.tracked.sides[foeId];
    const bench = foe.team.findIndex((_, i) => foe.activeIndex !== i);
    const shown = (change: Partial<TrackedPokemon>) =>
      describeView(withSide(view, foeId, (s) => withPokemon(s, bench, (p) => ({ ...p, hp: 40, maxHp: 100, fainted: false, ability: { id: 'regenerator', original: true }, ...change }))), sets, SEED).opposing.team[bench]!;
    expect(shown({}).hp).toEqual({ numerator: 73, denominator: 100 });
    expect(shown({ hp: 80 }).hp).toEqual({ numerator: 100, denominator: 100 });
    expect(shown({ hp: 100 }).hp).toEqual({ numerator: 100, denominator: 100 });
    expect(shown({ fainted: true, hp: 0 }).hp.numerator).toBe(0);
    expect(shown({ ability: { id: 'pressure', original: true } }).hp.numerator).toBe(40);
  });

  it('an own Pokémon in a forme that does not last (Minior-Meteor) is described in that forme, with the request\'s as its base, and rebuilds', { timeout: 120_000 }, () => {
    // The request's details keep the forme a Shields Down change leaves, while its stats are the Meteor forme's.
    const games = Array.from({ length: 3000 }, (_, g) => g).filter((g) => teamsOf(g).p1.includes('Minior')).slice(0, 8);
    expect(games.length).toBeGreaterThan(0);
    const found = games
      .flatMap((g) => play(1, 60, g))
      .find(({ view }) => {
        const own = view.team.find((p) => p.active);
        const tracked = view.tracked.sides[view.side].team.find((p) => p.name === own?.name);
        return view.side === 'p1' && view.requestKind === 'move' && own !== undefined && tracked !== undefined && tracked.species !== own.species;
      });
    expect(found).toBeDefined();
    const { view, sets } = found as Position;
    const own = view.team.find((p) => p.active)!;
    const tracked = view.tracked.sides[view.side].team.find((p) => p.name === own.name)!;
    const description = describeView(view, sets, SEED);
    const active = description.looking.team.find((p) => p.active)!;
    expect(speciesInfo(FORMAT, tracked.species).baseSpecies).toBe(speciesInfo(FORMAT, own.species).baseSpecies);
    expect(active).toMatchObject({ species: tracked.species, baseSpecies: own.species });
    expect(() => rebuild(description)).not.toThrow();
  });

  it('the tracker\'s lastItem, ateBerry and transformedInto are described for both sides, with the first species as the base species', () => {
    const { view, sets } = first;
    const foeId = other(view.side);
    const foeIndex = 0;
    const changed = withSide(
      withSide(view, foeId, (s) => withPokemon(s, foeIndex, (p) => ({ ...p, lastItem: 'sitrusberry', ateBerry: true, transformedInto: 'Pikachu', firstSpecies: 'Ditto' }))),
      view.side,
      (s) => withPokemon(s, s.team.findIndex((p) => p.name === (view.team.find((o) => o.active) as { name: string }).name), (p) => ({ ...p, lastItem: 'leftovers', ateBerry: false })),
    );
    const description = describeView(changed, sets, SEED);
    const foe = description.opposing.team[foeIndex]!;
    expect(foe).toMatchObject({ lastItem: 'sitrusberry', ateBerry: true, transformedInto: 'Pikachu', baseSpecies: 'Ditto' });
    expect(description.looking.team.find((p) => p.active)).toMatchObject({ lastItem: 'leftovers', ateBerry: false, transformedInto: null });
    expect('baseSpecies' in description.looking.team.find((p) => p.active)!).toBe(false);
  });

  describe('PP and the Choice lock of the looking side', () => {
    const { view, sets } = first;
    const activeIndex = view.team.findIndex((o) => o.active);
    const active = view.team[activeIndex]!;
    const trackedIndex = view.tracked.sides[view.side].team.findIndex((p) => p.name === active.name);
    const holding = (item: string, moves: NonNullable<PlayerView['activeRequest']>['moves'], uses: Record<string, number> = {}): PlayerView => ({
      ...withSide(view, view.side, (s) => withPokemon(s, trackedIndex, (p) => ({ ...p, moveUses: uses }))),
      team: view.team.map((o, i) => (i === activeIndex ? { ...o, item } : o)),
      activeRequest: { ...view.activeRequest!, moves },
    });
    const listed = active.moves.map((m, i) => ({ id: m.id, pp: 5, maxPp: 8, disabled: i !== 1 }));
    const offered = (description: ReturnType<typeof describeView>): { id: string; disabled: boolean }[] =>
      (JSON.parse(requestOf(rebuild(description), view.side) as string) as { active: { moves: { id: string; disabled: boolean }[] }[] }).active[0]!.moves;

    it('the bench takes the uses the tracker counted, for rebuild to take from the maximum PP', () => {
      const at = moves.find((p) => p.view.team.some((o) => !o.active && !o.fainted && p.view.tracked.sides[p.view.side].team.some((t) => t.name === o.name)));
      expect(at).toBeDefined();
      const own = at!.view;
      const name = own.team.find((o) => !o.active && !o.fainted && own.tracked.sides[own.side].team.some((t) => t.name === o.name))!.name;
      const bench = own.tracked.sides[own.side].team.findIndex((p) => p.name === name);
      const changed = withSide(own, own.side, (s) => withPokemon(s, bench, (p) => ({ ...p, moveUses: { tackle: 2 } })));
      expect(describeView(changed, at!.sets, SEED).looking.team.find((p) => p.name === name)!.moveUses).toEqual({ tackle: 2 });
    });

    it('a Choice item holder whose request disables all moves but one is locked into that one', () => {
      const description = describeView(holding('choicescarf', listed), sets, SEED);
      expect(description.looking.team.find((p) => p.active)!.effects).toContainEqual({ id: 'choicelock', began: null, move: active.moves[1]!.id });
      expect(offered(description).map((m) => m.disabled)).toEqual(active.moves.map((_, i) => i !== 1));
    });

    it('a Choice item holder whose other moves are all at 0 PP is no lock, and one with a disabled move still holding PP is', () => {
      const empty = listed.map((m, i) => (i === 1 ? m : { ...m, pp: 0 }));
      const none = describeView(holding('choicescarf', empty), sets, SEED).looking.team.find((p) => p.active)!;
      expect(none.effects.some((e) => e.id === 'choicelock')).toBe(false);
      const some = empty.map((m, i) => (i === 0 ? { ...m, pp: 3 } : m));
      const locked = describeView(holding('choicescarf', some), sets, SEED).looking.team.find((p) => p.active)!;
      expect(locked.effects).toContainEqual({ id: 'choicelock', began: null, move: active.moves[1]!.id });
    });

    const struggle = [{ id: 'struggle', pp: null, maxPp: null, disabled: false }];

    it('a Choice item holder offered only Struggle is locked into the move with the largest share of its PP used, with 0 PP', () => {
      const used = active.moves[2]!.id;
      const other = active.moves[0]!.id;
      const half = Math.ceil(moveInfo(FORMAT, used).maxPp / 2);
      const description = describeView(holding('choicespecs', struggle, { [used]: half, [other]: 1 }), sets, SEED);
      const described = description.looking.team.find((p) => p.active)!;
      expect(described.effects).toContainEqual({ id: 'choicelock', began: null, move: used });
      expect(described.moves.find((m) => m.id === used)!.pp).toBe(0);
      expect(offered(description).map((m) => m.id)).toEqual(['struggle']);
    });

    it('Struggle only with no move used half its PP is no lock, and no move is set to 0 PP', () => {
      const used = active.moves[2]!.id;
      const few = Math.ceil(moveInfo(FORMAT, used).maxPp / 2) - 1;
      const described = describeView(holding('choicespecs', struggle, { [used]: few }), sets, SEED).looking.team.find((p) => p.active)!;
      expect(described.effects.some((e) => e.id === 'choicelock')).toBe(false);
      expect(described.moves.some((m) => m.pp === 0)).toBe(false);
    });

    it('a usable move the slots do not hold (Mimic, a copied move) is no lock', () => {
      const foreign = listed.map((m, i) => (i === 1 ? { ...m, id: 'mimicked' } : m));
      const described = describeView(holding('choiceband', foreign), sets, SEED).looking.team.find((p) => p.active)!;
      expect(described.effects.some((e) => e.id === 'choicelock')).toBe(false);
    });

    it('a transformed active takes its uses from the PP its request shows, not from the tracker\'s count over the battle', () => {
      const copied = [{ id: 'earthquake', pp: 2, maxPp: 5, disabled: false }, { id: 'swordsdance', pp: 5, maxPp: 5, disabled: false }];
      const changed: PlayerView = {
        ...withSide(view, view.side, (s) => withPokemon(s, trackedIndex, (p) => ({ ...p, transformedInto: 'Garchomp', firstSpecies: p.species, moveUses: { earthquake: 7 } }))),
        activeRequest: { ...view.activeRequest!, moves: copied },
      };
      expect(describeView(changed, sets, SEED).looking.team.find((p) => p.active)!.moveUses).toEqual({ earthquake: 3, swordsdance: 0 });
    });

    it('no lock without a Choice item, or when more than one move is usable', () => {
      const noItem = describeView(holding('leftovers', listed), sets, SEED).looking.team.find((p) => p.active)!;
      expect(noItem.effects.some((e) => e.id === 'choicelock')).toBe(false);
      const free = describeView(holding('choiceband', listed.map((m) => ({ ...m, disabled: false }))), sets, SEED).looking.team.find((p) => p.active)!;
      expect(free.effects.some((e) => e.id === 'choicelock')).toBe(false);
    });
  });

  it('the stream\'s As One is the set\'s As One ability', () => {
    const { view, sets } = first;
    const foe = other(view.side);
    const shown = withSide(view, foe, (s) => withPokemon(s, 0, (p) => ({ ...p, ability: { id: 'asone', original: true } })));
    const asOne = sets.map((s, i) => (i === 0 ? { ...s, ability: 'asoneglastrier' } : s));
    expect(describeView(shown, asOne, SEED).opposing.team[0]!.ability).toBe('asoneglastrier');
    expect(describeView(shown, sets, SEED).opposing.team[0]!.ability).toBe('asone');
    // The second line of As One is Unnerve, which the client keeps for the active Calyrex.
    const unnerve = withSide(view, foe, (s) => withPokemon(s, 0, (p) => ({ ...p, ability: { id: 'unnerve', original: true } })));
    expect(describeView(unnerve, asOne, SEED).opposing.team[0]!.ability).toBe('asoneglastrier');
    expect(describeView(unnerve, sets, SEED).opposing.team[0]!.ability).toBe('unnerve');
  });

  it('an own fainted Pokémon with no maximum HP in the request or the tracker has the stand-in maximum HP', () => {
    const { view, sets } = first;
    const own = view.side;
    const index = view.team.findIndex((p) => !p.active);
    const bench = view.team[index]!;
    const faint = { ...view, team: view.team.map((p, i) => (i === index ? { ...p, fainted: true, hp: 0, maxHp: null } : p)) };
    const without = withSide(faint, own, (s) => ({ ...s, team: s.team.filter((p) => p.name !== bench.name) }));
    const base = speciesInfo(view.format, bench.species).baseStats.hp;
    const expected = base === 1 ? 1 : Math.floor(((2 * base + 31 + 21) * bench.level) / 100) + bench.level + 10;
    const looked = describeView(without, sets, SEED).looking.team[index]!;
    expect(looked.maxHp).toBe(expected);
    expect(looked.hp).toEqual({ numerator: 0, denominator: expected });
    expect(looked.appeared).toBe(false);
    // The same stand-in is the HP the request gives, for a Pokémon that has not fainted.
    const live = { ...view, team: view.team.map((p, i) => (i === index ? { ...p, fainted: false, hp: bench.maxHp ?? 1, maxHp: null } : p)) };
    throwsPosition(() => describeView(withSide(live, own, (s) => ({ ...s, team: s.team.filter((p) => p.name !== bench.name) })), sets, SEED), /no maximum HP/);
  });

  it('an own fainted Pokémon takes its maximum HP from the tracker', () => {
    const { view, sets } = first;
    const index = view.team.findIndex((p) => p.active);
    const active = view.team[index]!;
    const faint = { ...view, team: view.team.map((p, i) => (i === index ? { ...p, active: false, fainted: true, hp: 0, maxHp: null } : p)) };
    const looked = describeView(faint, sets, SEED).looking.team[index]!;
    expect(looked.maxHp).toBe(active.maxHp);
    expect(looked.hp).toEqual({ numerator: 0, denominator: active.maxHp });
    expect(looked.fainted).toBe(true);
  });

  it('an own fainted Pokémon whose tracked forme is not its requested one has the stand-in maximum HP, not the tracker\'s', () => {
    const { view, sets } = first;
    const index = view.team.findIndex((p) => p.active);
    const active = view.team[index]!;
    const faint = { ...view, team: view.team.map((p, i) => (i === index ? { ...p, active: false, fainted: true, hp: 0, maxHp: null } : p)) };
    const otherForme = withSide(faint, view.side, (s) => ({ ...s, team: s.team.map((p) => (p.name === active.name ? { ...p, species: `${p.species}-Stellar`, maxHp: 9999 } : p)) }));
    const base = speciesInfo(view.format, active.species).baseStats.hp;
    const expected = base === 1 ? 1 : Math.floor(((2 * base + 31 + 21) * active.level) / 100) + active.level + 10;
    expect(describeView(otherForme, sets, SEED).looking.team[index]!.maxHp).toBe(expected);
  });

  it('an own Pokémon under an Illusion is described from the tracker\'s active entry', () => {
    const found = moves.find((p) => {
      const tracked = p.view.tracked.sides[p.view.side];
      const active = p.view.team.find((o) => o.active);
      return active !== undefined && tracked.active !== null && tracked.active.name !== active.name;
    }) as Position;
    expect(found).toBeDefined();
    const tracked = found.view.tracked.sides[found.view.side];
    const description = describeView(found.view, found.sets, SEED);
    const active = description.looking.team.find((p) => p.active)!;
    expect(active.appeared).toBe(true);
    expect(active.enteredTurn).toBe(tracked.active!.enteredTurn);
    const named = description.looking.team.find((p) => !p.active && p.name === tracked.active!.name);
    if (named !== undefined) expect(named.appeared).toBe(false);
  });

  describe('an Illusion that is disguised again after a reveal', () => {
    // The own active is tracked under the name of an own bench Pokémon, the entry named like the request's active is the stale one
    // from before the reveal, and the bench Pokémon of the disguise's name has the tracked entry of the disguise.
    const base = moves.find((p) => p.view.team.some((o) => !o.active) && p.view.tracked.sides[p.view.side].active !== null) as Position;
    const view0 = base.view;
    const own = view0.side;
    const real = view0.team.find((p) => p.active)!;
    const benched = view0.team.find((p) => !p.active)!;
    const entry = view0.tracked.sides[own].active!;
    const zero = { atk: 0, def: 0, spa: 0, spd: 0, spe: 0, accuracy: 0, evasion: 0 };
    const disguised = (ability: string): PlayerView => {
      const disguise: TrackedPokemon = {
        ...entry,
        name: benched.name,
        boosts: { ...zero, atk: 2 },
        enteredTurn: 4,
        statusBegan: 3,
        effects: [{ id: 'taunt', began: 4, move: null }],
      };
      const stale: TrackedPokemon = { ...entry, name: real.name, boosts: { ...zero, spe: 3 }, effects: [], enteredTurn: 1 };
      const sideView = view0.tracked.sides[own];
      const rest = sideView.team.filter((t) => t.name !== real.name && t.name !== benched.name);
      const team = [stale, disguise, ...rest];
      return {
        ...view0,
        team: view0.team.map((p) => (p.active ? { ...p, ability } : p)),
        tracked: { ...view0.tracked, sides: { ...view0.tracked.sides, [own]: { ...sideView, team, active: disguise, activeIndex: 1 } } },
      };
    };

    it('describes the active from the tracker\'s active entry, and the namesake on the bench as not seen', () => {
      const description = describeView(disguised('illusion'), base.sets, SEED);
      const active = description.looking.team.find((p) => p.active)!;
      expect(active.name).toBe(real.name);
      expect(active.boosts.atk).toBe(2);
      expect(active.boosts.spe).toBe(0);
      expect(active.enteredTurn).toBe(4);
      expect(active.statusBegan).toBe(3);
      expect(active.effects.map((e) => e.id)).toEqual(['taunt']);
      const namesake = description.looking.team.find((p) => p.name === benched.name)!;
      expect(namesake.active).toBe(false);
      expect(namesake.appeared).toBe(false);
      expect(namesake.boosts).toEqual(zero);
      expect(namesake.effects).toEqual([]);
    });

    it('a name that differs without an Illusion throws', () => {
      throwsPosition(() => describeView(disguised('pressure'), base.sets, SEED), /not illusion/);
    });
  });

  describe('the states of the position the view shows are described, by the simulator\'s id', () => {
    const foeOf = (v: PlayerView): SideId => other(v.side);
    it('a side condition with layers, weather, terrain and a field effect', () => {
      const { view, sets } = first;
      const foe = foeOf(view);
      const set = withSide(view, foe, (s) => ({
        ...s,
        conditionStates: [{ id: 'spikes', began: 2, layers: 3 }, { id: 'reflect', began: 3, layers: 1 }],
      }));
      const shown = {
        ...set,
        tracked: { ...set.tracked, weather: 'raindance', weatherBegan: 2, terrain: { id: 'grassyterrain', began: 3 }, fieldEffects: [{ id: 'trickroom', began: 4 }] },
      } as PlayerView;
      const d = describeView(shown, sets, SEED);
      expect(d.opposing.conditions).toEqual([{ id: 'spikes', began: 2, layers: 3 }, { id: 'reflect', began: 3 }]);
      expect(d.weather).toEqual({ id: 'raindance', began: 2 });
      expect(d.terrain).toEqual({ id: 'grassyterrain', began: 3 });
      expect(d.field).toEqual([{ id: 'trickroom', began: 4 }]);
    });

    it('a trapping move is partiallytrapped, with the move', () => {
      const { view, sets } = first;
      const shown = withSide(view, foeOf(view), (s) =>
        withPokemon(s, s.activeIndex!, (p) => ({ ...p, effects: [{ id: 'firespin', began: 2, move: null }] })),
      );
      const active = describeView(shown, sets, SEED).opposing.team.find((p) => p.active)!;
      expect(active.effects).toEqual([{ id: 'partiallytrapped', began: 2, move: 'firespin' }]);
    });

    it('a tracked trapped effect (Mean Look, Block, Spider Web, Anchor Shot, Jaw Lock and the like) is the position effect trapped, with no move', () => {
      const { view, sets } = first;
      const shown = withSide(view, foeOf(view), (s) =>
        withPokemon(s, s.activeIndex!, (p) => ({ ...p, effects: [{ id: 'trapped', began: 3, move: null }] })),
      );
      const active = describeView(shown, sets, SEED).opposing.team.find((p) => p.active)!;
      expect(active.effects).toEqual([{ id: 'trapped', began: 3 }]);
    });
  });

  it('teraUsed of each side is the tracker\'s, whatever the request or the Tera types say', () => {
    for (const { view, sets } of moves) {
      const description = describeView(view, sets, SEED);
      expect(description.looking.teraUsed).toBe(view.tracked.sides[view.side].teraUsed);
      expect(description.opposing.teraUsed).toBe(view.tracked.sides[other(view.side)].teraUsed);
    }
    const { view, sets } = first;
    const foe = other(view.side);
    // An opposing Tera user that fainted has no tracked Tera type, and the side has still used its Tera.
    const fainted = withSide(view, foe, (s) => ({ ...s, teraUsed: true, team: s.team.map((p) => ({ ...p, teraType: null })) }));
    expect(describeView(fainted, sets, SEED).opposing.teraUsed).toBe(true);
    const unused = withSide(view, foe, (s) => ({ ...s, teraUsed: false, team: s.team.map((p) => ({ ...p, teraType: 'Fire' })) }));
    expect(describeView(unused, sets, SEED).opposing.teraUsed).toBe(false);
    // A locked active (Outrage, a recharge) has no canTerastallize in its request, and has not used its Tera.
    const locked = {
      ...withSide(view, view.side, (s) => ({ ...s, teraUsed: false })),
      team: view.team.map((p) => ({ ...p, terastallized: null, teraType: p.active ? 'Fire' : p.teraType })),
      activeRequest: { ...view.activeRequest!, canTerastallize: null },
    } as PlayerView;
    expect(describeView(locked, sets, SEED).looking.teraUsed).toBe(false);
  });

  it('rebuild accepts it', { timeout: 600_000 }, () => {
    const both = positions.filter((p) => p.bothMove);
    let thrown = 0;
    const failures: string[] = [];
    for (const { game, view, sets } of both) {
      try {
        rebuild(describeView(view, sets, SEED));
      } catch (error) {
        thrown++;
        failures.push(`game ${game} turn ${view.turn} ${view.side}: ${(error as Error).message}`);
      }
    }
    console.log(`rebuild accepts it: ${both.length} positions, ${thrown} threw`);
    expect(both.length).toBeGreaterThan(tierSize({ smoke: 20, full: 200 }));
    expect(failures).toEqual([]);
  });

  describe('throws position-exception for', () => {
    it('a forced switch', () => {
      const forced = positions.find((p) => p.view.requestKind !== 'move');
      expect(forced).toBeDefined();
      throwsPosition(() => describeView(forced!.view, forced!.sets, SEED), /not an ordinary move request/);
    });

    it('sets of the wrong length', () => {
      throwsPosition(() => describeView(first.view, first.sets.slice(1), SEED), /sets were given/);
      throwsPosition(() => describeView(first.view, [...first.sets, first.sets[0]!], SEED), /sets were given/);
    });

    it('an effect with no row', () => {
      const bogus = { id: 'nosucheffect', began: 1, move: null };
      const foe = other(first.view.side);
      const onFoe = withSide(first.view, foe, (s) => withPokemon(s, s.activeIndex!, (p) => ({ ...p, effects: [bogus] })));
      throwsPosition(() => describeView(onFoe, first.sets, SEED), /nosucheffect/);
      const own = first.view.side;
      const onOwn = withSide(first.view, own, (s) => withPokemon(s, s.activeIndex!, (p) => ({ ...p, effects: [bogus] })));
      throwsPosition(() => describeView(onOwn, first.sets, SEED), /nosucheffect/);
      const weather = { ...first.view, tracked: { ...first.view.tracked, weather: 'nosuchweather' } };
      throwsPosition(() => describeView(weather, first.sets, SEED), /nosuchweather/);
    });

    it('an opposing active that has no turn it came in', () => {
      const foe = other(first.view.side);
      const view = withSide(first.view, foe, (s) => withPokemon(s, s.activeIndex!, (p) => ({ ...p, enteredTurn: null })));
      throwsPosition(() => describeView(view, first.sets, SEED), /no turn it came in/);
    });

    it('an own active Pokémon the tracker has no entry for (with no active entry to stand for it)', () => {
      const own = first.view.side;
      const name = first.view.team.find((p) => p.active)!.name;
      const view = withSide(first.view, own, (s) => ({ ...s, team: s.team.filter((p) => p.name !== name) }));
      throwsPosition(() => describeView(view, first.sets, SEED), /tracker has no Pok/);
    });
  });

  describe('EFFECT_IDS', () => {
    it('has a row for every id the testkit table of the tracker check has', () => {
      for (const id of Object.keys(TESTKIT_EFFECT_IDS)) expect(Object.hasOwn(EFFECT_IDS, id), id).toBe(true);
    });

    it('every id that maps to an effect is one rebuild can set, or one it refuses', () => {
      const mapped = [...new Set(Object.values(EFFECT_IDS).filter((id): id is string => id !== null))];
      const refused: string[] = [];
      // The baseline, with no effect added, rebuilds, so a refusal below is the effect's.
      const baseline = positions.find((p) => p.bothMove) as Position;
      expect(() => rebuild(describeView(baseline.view, baseline.sets, SEED))).not.toThrow();
      for (const id of mapped) {
        if (REBUILD_EFFECTS.includes(id)) continue;
        refused.push(id);
        const foe = other(baseline.view.side);
        const view = withSide(baseline.view, foe, (s) =>
          withPokemon(s, s.activeIndex!, (p) => ({ ...p, effects: [{ id, began: 1, move: null }] })),
        );
        const description = describeView(view, baseline.sets, SEED);
        expect(() => rebuild(description), id).toThrow(SimulatorError);
        expect(() => rebuild(description), id).toThrow(new RegExp(id));
      }
      expect(refused.length).toBeGreaterThan(0);
    });

    it('a tracker id that has no simulator state maps to null, and is left out of the description', () => {
      const foe = other(first.view.side);
      const view = withSide(first.view, foe, (s) =>
        withPokemon(s, s.activeIndex!, (p) => ({ ...p, effects: [{ id: 'typechange', began: 1, move: null }] })),
      );
      expect(EFFECT_IDS.typechange).toBeNull();
      const active = describeView(view, first.sets, SEED).opposing.team.find((p) => p.active)!;
      expect(active.effects).toEqual([]);
    });

    it("Supreme Overlord's fallen1 to fallen5 is the active Pokémon's fallen count, on either side, not an effect", () => {
      const { view, sets } = first;
      const foe = other(view.side);
      const fallen = (id: string) => (s: TrackedSide) =>
        withPokemon(s, s.activeIndex!, (p) => ({ ...p, effects: [{ id, began: 1, move: null }] }));
      for (const n of [1, 3, 5]) {
        const opposing = describeView(withSide(view, foe, fallen(`fallen${n}`)), sets, SEED).opposing.team.find((p) => p.active)!;
        expect(opposing.fallen).toBe(n);
        expect(opposing.effects).toEqual([]);
        const looking = describeView(withSide(view, view.side, fallen(`fallen${n}`)), sets, SEED).looking.team.find((p) => p.active)!;
        expect(looking.fallen).toBe(n);
        expect(looking.effects).toEqual([]);
      }
      const none = describeView(view, sets, SEED);
      expect([...none.looking.team, ...none.opposing.team].every((p) => p.fallen === undefined)).toBe(true);
    });

    it('a benched Pokémon the tracker still shows with fallenN gets no fallen count, on either side', () => {
      const benchOf = (s: TrackedSide) => s.team.findIndex((_, i) => i !== s.activeIndex);
      const at = moves.find((p) => Object.values(p.view.tracked.sides).every((s) => benchOf(s) >= 0));
      expect(at).toBeDefined();
      const { view, sets } = at as Position;
      let shown = view;
      for (const side of [view.side, other(view.side)]) {
        shown = withSide(shown, side, (s) => withPokemon(s, benchOf(s), (p) => ({ ...p, effects: [{ id: 'fallen3', began: 1, move: null }] })));
      }
      const d = describeView(shown, sets, SEED);
      expect([...d.looking.team, ...d.opposing.team].every((p) => p.fallen === undefined)).toBe(true);
    });
  });
});
