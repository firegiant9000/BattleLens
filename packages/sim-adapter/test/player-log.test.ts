// S0-10: the player-view protocol stream, the only thing the tracker is given.
import { describe, expect, it } from 'vitest';
import { toFormatId, toSeed } from '@battlelens/core';
import type { Action, SideId } from '@battlelens/core';
import {
  create,
  generateTeam,
  importTeam,
  legalActions,
  logOf,
  playerLogOf,
  restore,
  snapshot,
  statusOf,
  step,
  truthOf,
} from '../src/index.js';
import type { SimBattle } from '../src/index.js';

const RANDOM = toFormatId('gen9randombattle');
const AG = toFormatId('gen9nationaldexag');
const SEED = toSeed([1, 2, 3, 4]);
const DEFAULT: Action = { kind: 'default' };

const team = (...sets: string[]): string => importTeam(sets.join('\n\n'));
const BLISSEY = ['Blissey', 'Ability: Natural Cure', '- Seismic Toss', '- Soft-Boiled'].join('\n');
const PIKACHU = ['Pikachu', 'Ability: Static', '- Thunderbolt', '- Quick Attack'].join('\n');
const CATERPIE = ['Caterpie', 'Ability: Shield Dust', 'Level: 1', '- Tackle'].join('\n');
const MAGIKARP = ['Magikarp', 'Ability: Swift Swim', 'Level: 1', '- Splash'].join('\n');

/**
 * Blissey (p1) against a level 1 Caterpie (p2), after one turn in which Blissey's Soft-Boiled failed at
 * full HP and Caterpie's Tackle took a sliver of Blissey's HP. Blissey is damaged and nothing fainted.
 */
function afterOneTackle(): SimBattle {
  const battle = create({ format: AG, seed: SEED, teams: { p1: team(BLISSEY, PIKACHU), p2: team(CATERPIE, MAGIKARP) } });
  step(battle, { p1: DEFAULT, p2: DEFAULT });
  step(battle, { p1: { kind: 'move', slot: 2 }, p2: { kind: 'move', slot: 1 } });
  return battle;
}

/** The last field of the last line that starts with `prefix`: the HP text of a switch or damage line. */
function lastHpText(lines: readonly string[], prefix: string): string {
  const line = lines.findLast((l) => l.startsWith(prefix));
  expect(line, `a line starting with ${prefix}`).toBeDefined();
  return line!.split('|').at(-1)!;
}

describe('playerLogOf', () => {
  it('shows exact HP for the side whose stream it is, and a fraction of 100 for the other side', () => {
    const battle = afterOneTackle();
    const truth = truthOf(battle);
    const blissey = truth.sides.p1.active!;
    const caterpie = truth.sides.p2.active!;
    expect(blissey.hp).toBeLessThan(blissey.maxHp);
    expect(blissey.hp).toBeGreaterThan(0);
    // Neither maximum is 100, so an exact value cannot be mistaken for a percentage.
    expect(blissey.maxHp).not.toBe(100);
    expect(caterpie.maxHp).not.toBe(100);

    const p1 = playerLogOf(battle, 'p1');
    const p2 = playerLogOf(battle, 'p2');

    expect(lastHpText(p1, '|-damage|p1a: Blissey|')).toBe(`${blissey.hp}/${blissey.maxHp}`);
    expect(lastHpText(p2, '|-damage|p1a: Blissey|')).toMatch(/^\d+\/100$/);
    expect(lastHpText(p2, '|switch|p2a: Caterpie|')).toBe(`${caterpie.hp}/${caterpie.maxHp}`);
    expect(lastHpText(p1, '|switch|p2a: Caterpie|')).toBe('100/100');

    // No line of p1's stream gives away the other side's exact maximum, and the reverse.
    expect(p1.filter((line) => line.includes(`/${caterpie.maxHp}`))).toEqual([]);
    expect(p2.filter((line) => line.includes(`/${blissey.maxHp}`))).toEqual([]);
  });

  it('holds no split marker and no empty line, and differs from the other side only where the log is split', () => {
    const battle = afterOneTackle();
    const log = logOf(battle);
    const splits = log.filter((line) => line.startsWith('|split|')).length;
    expect(splits).toBeGreaterThan(0);

    const p1 = playerLogOf(battle, 'p1');
    const p2 = playerLogOf(battle, 'p2');
    for (const lines of [p1, p2]) {
      expect(lines.filter((line) => line === '' || line.startsWith('|split|'))).toEqual([]);
      // Every line a player is sent is a line of the full log.
      expect(lines.filter((line) => !log.includes(line))).toEqual([]);
    }
    expect(p1.length).toBe(p2.length);
    const differing = p1.filter((line, i) => line !== p2[i]).length;
    expect(differing).toBeGreaterThan(0);
    expect(differing).toBeLessThanOrEqual(splits);
  });

  it('gives the same lines for a battle restored from a snapshot', () => {
    const battle = afterOneTackle();
    const copy = restore(snapshot(battle));
    for (const side of ['p1', 'p2'] as const) expect(playerLogOf(copy, side)).toEqual(playerLogOf(battle, side));
  });

  // The simulator can change a line of an earlier turn (see playerLogOf); in this game it does not.
  it('grows at every decision point of this Random Battle game, the earlier lines a prefix of the later', () => {
    const battle = create({
      format: RANDOM,
      seed: SEED,
      teams: { p1: generateTeam(RANDOM, toSeed([1, 1, 1, 1])), p2: generateTeam(RANDOM, toSeed([2, 2, 2, 2])) },
    });
    let before = { p1: playerLogOf(battle, 'p1'), p2: playerLogOf(battle, 'p2') };
    let decisions = 0;
    while (!statusOf(battle).ended && decisions < 60) {
      // The last legal action is a switch whenever one is legal, so the game has switches and moves.
      const pick = (side: SideId): Action | undefined => legalActions(battle, side, 'omniscient').at(decisions % 3 === 0 ? -1 : 0);
      const p1 = pick('p1');
      const p2 = pick('p2');
      step(battle, { ...(p1 && { p1 }), ...(p2 && { p2 }) });
      decisions++;
      const after = { p1: playerLogOf(battle, 'p1'), p2: playerLogOf(battle, 'p2') };
      for (const side of ['p1', 'p2'] as const) {
        expect(after[side].length, `${side} at decision ${decisions}`).toBeGreaterThan(before[side].length);
        expect(after[side].slice(0, before[side].length), `${side} at decision ${decisions}`).toEqual(before[side]);
      }
      before = after;
    }
    expect(decisions).toBeGreaterThan(10);
  });

  it('refuses a side that is not p1 or p2', () => {
    const battle = afterOneTackle();
    expect(() => playerLogOf(battle, 'p3' as SideId)).toThrow(TypeError);
  });
});
