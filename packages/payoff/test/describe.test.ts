import { describe, expect, it } from 'vitest';
import { AdapterError, SimulatorError } from '@battlelens/core';
import type { SideId } from '@battlelens/core';
import type { PlayerView } from '@battlelens/player-view';
import { REBUILD_EFFECTS, rebuild } from '@battlelens/sim-adapter';
import { seed4, tierSize } from '@battlelens/testkit';
import { EFFECT_IDS, describeView } from '../src/describe.js';
import { play } from './played.js';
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
        expect(p.hp).toEqual({ numerator: foe.team[i]!.hp, denominator: foe.team[i]!.maxHp });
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

  it('the stream\'s As One is the set\'s As One ability', () => {
    const { view, sets } = first;
    const foe = other(view.side);
    const shown = withSide(view, foe, (s) => withPokemon(s, 0, (p) => ({ ...p, ability: { id: 'asone', original: true } })));
    const asOne = sets.map((s, i) => (i === 0 ? { ...s, ability: 'asoneglastrier' } : s));
    expect(describeView(shown, asOne, SEED).opposing.team[0]!.ability).toBe('asoneglastrier');
    expect(describeView(shown, sets, SEED).opposing.team[0]!.ability).toBe('asone');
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
    // With no tracked entry either, there is no maximum HP to give.
    const own = view.side;
    const without = withSide(faint, own, (s) => ({ ...s, team: s.team.filter((p) => p.name !== active.name) }));
    throwsPosition(() => describeView(without, sets, SEED), /tracker has no Pok/);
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

    it('an own active Pokémon the tracker has no entry for', () => {
      const own = first.view.side;
      const name = first.view.team.find((p) => p.active)!.name;
      const view = withSide(first.view, own, (s) => ({ ...s, team: s.team.filter((p) => p.name !== name) }));
      throwsPosition(() => describeView(view, first.sets, SEED), /tracker has no Pok/);
    });
  });

  describe('EFFECT_IDS', () => {
    it('every id that maps to an effect is one rebuild can set, or one it refuses', () => {
      const mapped = [...new Set(Object.values(EFFECT_IDS).filter((id): id is string => id !== null))];
      const refused: string[] = [];
      for (const id of mapped) {
        if (REBUILD_EFFECTS.includes(id)) continue;
        refused.push(id);
        const foe = other(first.view.side);
        const view = withSide(first.view, foe, (s) =>
          withPokemon(s, s.activeIndex!, (p) => ({ ...p, effects: [{ id, began: 1, move: null }] })),
        );
        const description = describeView(view, first.sets, SEED);
        expect(() => rebuild(description), id).toThrow(SimulatorError);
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
  });
});
