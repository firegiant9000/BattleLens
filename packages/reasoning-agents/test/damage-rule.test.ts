// S2-15: the max-damage rule from a player's view. Views come from createPlayerView fed playerObservation of
// National Dex AG battles the test creates with fixed teams (the rule itself is not tied to a format).
import { describe, expect, it } from 'vitest';
import { AdapterError, toFormatId } from '@battlelens/core';
import type { Action, SideId } from '@battlelens/core';
import { playerObservation } from '@battlelens/arena';
import { create, importTeam, step } from '@battlelens/sim-adapter';
import type { SimBattle } from '@battlelens/sim-adapter';
import { seed4 } from '@battlelens/testkit';
import { createPlayerView } from '@battlelens/player-view';
import type { PlayerView } from '@battlelens/player-view';
import { decideByDamage, hpFromFraction, playerAgentOf, requireRandomBattle } from '../src/index.js';
import type { DefenderGuess } from '../src/index.js';

const AG = toFormatId('gen9nationaldexag');
const DEFAULT: Action = { kind: 'default' };

// Bulky on the physical side (Blissey's Defense is its low stat), so Thunderbolt beats Quick Attack against it.
const GUESS: DefenderGuess = {
  weight: 1,
  item: '',
  ability: 'pressure',
  nature: 'Serious',
  evs: { hp: 252, atk: 0, def: 252, spa: 0, spd: 0, spe: 4 },
  ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 },
};

function set(headline: string, details: readonly string[], moves: readonly string[]): string {
  return [headline, ...details, ...moves.map((move) => `- ${move}`)].join('\n');
}
const team = (...sets: string[]): string => importTeam(sets.join('\n\n'));

const PIKACHU = set('Pikachu', ['Ability: Static', 'Tera Type: Electric'], ['Quick Attack', 'Thunderbolt']);
const BLISSEY = set('Blissey', ['Ability: Natural Cure'], ['Soft-Boiled', 'Toxic']);
const DUGTRIO = set('Dugtrio', ['Ability: Arena Trap'], ['Earthquake', 'Tackle']);
const MAGIKARP = set('Magikarp', ['Ability: Swift Swim', 'Level: 1'], ['Splash']);

/** The view of `side` once team preview is answered and the first move request stands. */
function viewAfterPreview(p1: string, p2: string, side: SideId = 'p1'): PlayerView {
  const battle = create({ format: AG, seed: seed4(1), teams: { p1, p2 } });
  const stream = { handed: [] as string[] };
  const next = createPlayerView({ format: AG, side, seed: 1 });
  next(playerObservation(battle, AG, side, stream, null));
  step(battle, { p1: DEFAULT, p2: DEFAULT });
  return next(playerObservation(battle, AG, side, stream, null));
}

describe('decideByDamage', () => {
  it('picks the move that does the most damage', () => {
    const view = viewAfterPreview(team(PIKACHU), team(BLISSEY));
    const { action, explanation } = decideByDamage(view, [GUESS]);
    expect(action).toEqual({ kind: 'move', slot: 2 });
    expect(explanation.took).toBe('rule');
    expect(explanation.moves.map((m) => m.id)).toEqual(['quickattack', 'thunderbolt']);
    expect(explanation.moves[1]!.mean).toBeGreaterThan(explanation.moves[0]!.mean!);
  });

  it('picks another move when the strongest does nothing', () => {
    const view = viewAfterPreview(team(PIKACHU), team(DUGTRIO));
    const { action, explanation } = decideByDamage(view, [GUESS]);
    expect(action).toEqual({ kind: 'move', slot: 1 });
    expect(explanation.moves[1]!.mean).toBe(0);
  });

  it('takes the first listed move when it has only status moves', () => {
    const view = viewAfterPreview(team(BLISSEY), team(PIKACHU));
    const { action, explanation } = decideByDamage(view, [GUESS]);
    expect(action).toEqual({ kind: 'move', slot: 1 });
    expect(explanation.took).toBe('rule');
    expect(explanation.moves.map((m) => m.mean)).toEqual([null, null]);
  });

  it('never answers with a gimmick or a possiblyIllegal key', () => {
    const view = viewAfterPreview(team(PIKACHU), team(BLISSEY));
    expect(view.legalActions.some((a) => a.kind === 'move' && a.modifier !== undefined)).toBe(true);
    const { action } = decideByDamage(view, [GUESS]);
    expect(Object.keys(action).sort()).toEqual(['kind', 'slot']);
    expect('possiblyIllegal' in action).toBe(false);
  });

  it('one plain move is taken without asking the calculator', () => {
    const lockedView = viewAfterPreview(team(MAGIKARP), team(BLISSEY));
    const { action, explanation } = decideByDamage(lockedView, [GUESS]);
    expect(explanation.took).toBe('only-move');
    expect(action).toEqual({ kind: 'move', slot: 1 });
  });

  it('weighs the defenders: the choice follows the heavier guess', () => {
    const view = viewAfterPreview(team(DUGTRIO), team(BLISSEY));
    const levitate: DefenderGuess = { ...GUESS, ability: 'levitate' };
    const illuminate: DefenderGuess = { ...GUESS, ability: 'illuminate' };
    expect(decideByDamage(view, [{ ...levitate, weight: 0.9 }, { ...illuminate, weight: 0.1 }]).action).toEqual({ kind: 'move', slot: 2 });
    expect(decideByDamage(view, [{ ...levitate, weight: 0.1 }, { ...illuminate, weight: 0.9 }]).action).toEqual({ kind: 'move', slot: 1 });
  });

  it('takes the first listed action at a forced switch', () => {
    const battle = create({ format: AG, seed: seed4(1), teams: { p1: team(MAGIKARP, BLISSEY), p2: team(PIKACHU) } });
    const stream = { handed: [] as string[] };
    const next = createPlayerView({ format: AG, side: 'p1', seed: 1 });
    next(playerObservation(battle, AG, 'p1', stream, null));
    step(battle, { p1: DEFAULT, p2: DEFAULT });
    next(playerObservation(battle, AG, 'p1', stream, null));
    step(battle, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 2 } });
    const view = next(playerObservation(battle, AG, 'p1', stream, null));
    expect(view.requestKind).toBe('switch');
    const { action, explanation } = decideByDamage(view, [GUESS]);
    expect(explanation.took).toBe('first-listed');
    expect(action.kind).toBe('switch');
  });

  it('a calculator error is thrown, never scored', () => {
    const view = viewAfterPreview(team(PIKACHU), team(BLISSEY));
    expect(() => decideByDamage(view, [{ ...GUESS, ability: 'notanability' }])).toThrow(AdapterError);
  });

  it('a guess weight that is negative or not finite is an error even when the total is positive', () => {
    const view = viewAfterPreview(team(PIKACHU), team(BLISSEY));
    expect(() => decideByDamage(view, [{ ...GUESS, weight: -1 }, { ...GUESS, weight: 3 }])).toThrow(/weight/);
    expect(() => decideByDamage(view, [{ ...GUESS, weight: NaN }, { ...GUESS, weight: 1 }])).toThrow(/weight/);
    expect(() => decideByDamage(view, [{ ...GUESS, weight: Infinity }])).toThrow(/weight/);
  });

  it('a bad guess list is an error on a request that scores nothing too', () => {
    const view = viewAfterPreview(team(MAGIKARP), team(PIKACHU));
    expect(decideByDamage(view, [GUESS]).explanation.took).toBe('only-move');
    expect(() => decideByDamage(view, [{ ...GUESS, weight: -1 }, { ...GUESS, weight: 3 }])).toThrow(/weight/);
    expect(() => decideByDamage(view, [])).toThrow(/no weight/);
    expect(() => decideByDamage(view, [{ ...GUESS, weight: 0 }])).toThrow(/no weight/);
  });

  it('a move request with no opposing active Pokemon is an error', () => {
    const view = viewAfterPreview(team(PIKACHU), team(BLISSEY));
    const tracked = { ...view.tracked, sides: { ...view.tracked.sides, p2: { ...view.tracked.sides.p2, active: null } } };
    expect(() => decideByDamage({ ...view, tracked }, [GUESS])).toThrow(/opposing/);
  });
});

describe('hpFromFraction', () => {
  it('never gives 0 for a Pokemon that has not fainted', () => {
    expect(hpFromFraction(300, 1, 100)).toBe(3);
    expect(hpFromFraction(1, 1, 100)).toBe(1);
  });
});

describe('explained', () => {
  it('playerAgentOf keeps the action only, and requireRandomBattle refuses another format', () => {
    const agent = playerAgentOf({
      info: { id: 'x', version: '1', settings: {}, datasets: [] },
      start: () => () => ({ action: DEFAULT, explanation: 1 }),
    });
    expect(agent.kind).toBe('player');
    const obs = playerObservation(create({ format: AG, seed: seed4(1), teams: { p1: team(PIKACHU), p2: team(BLISSEY) } }), AG, 'p1', { handed: [] }, null);
    expect(agent.start({ format: AG, side: 'p1', seed: 1 })(obs)).toEqual(DEFAULT);
    expect(() => requireRandomBattle({ format: AG, side: 'p1', seed: 1 }, 'x')).toThrow(/gen9randombattle/);
    expect(() => requireRandomBattle({ format: toFormatId('gen9randombattle'), side: 'p1', seed: 1 }, 'x')).not.toThrow();
  });
});
