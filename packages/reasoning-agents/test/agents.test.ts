// S2-19: what holds for every reasoning agent: it plays, forgets between games and repeats; a failure compromises the game.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdapterError, toFormatId } from '@battlelens/core';
import type { Action, GameStart, PlayerAgent, PlayerObservation, SideId } from '@battlelens/core';
import { playGame, replayGame } from '@battlelens/arena';
import type { GameRecord } from '@battlelens/arena';
import { movesFirst } from '@battlelens/agents';
import { generateTeam } from '@battlelens/sim-adapter';
import { seed4, tierSize } from '@battlelens/testkit';
import { maxDamage } from '../src/index.js';

type Calc = typeof import('@battlelens/calc-adapter');

/** What a test replaces; reset before each test. */
const hooks: { damageRolls?: (original: Calc['damageRolls'], ...args: Parameters<Calc['damageRolls']>) => ReturnType<Calc['damageRolls']> } = {};

vi.mock('@battlelens/calc-adapter', async (importOriginal) => {
  const original = await importOriginal<Calc>();
  return {
    ...original,
    damageRolls: (...args: Parameters<Calc['damageRolls']>) =>
      hooks.damageRolls ? hooks.damageRolls(original.damageRolls, ...args) : original.damageRolls(...args),
  };
});

beforeEach(() => {
  delete hooks.damageRolls;
});

const RANDOM = toFormatId('gen9randombattle');
const PROVENANCE = {
  commit: '0000000000000000000000000000000000000000',
  dirty: false,
  node: 'v0.0.0',
  os: { platform: 'test', release: '0', arch: 'test' },
  packages: {},
};

/** Battle seeds 300.. and team seeds 400.. : outside the reporting seeds (5_000_000 and 6_000_000). */
const BATTLE_SEED = 300;
const TEAM_SEED = 400;

/** A game of gen9randombattle on the teams generated from game `g`'s team seeds. */
function play(g: number, agents: Readonly<Record<SideId, PlayerAgent>>): GameRecord {
  const team = (side: SideId, seed: number) => ({
    packed: generateTeam(RANDOM, seed4(seed)),
    source: { kind: 'generated' as const, seed: seed4(seed) },
    side,
  });
  const p1 = team('p1', TEAM_SEED + 2 * g);
  const p2 = team('p2', TEAM_SEED + 2 * g + 1);
  return playGame({
    format: RANDOM,
    seed: seed4(BATTLE_SEED + g),
    teams: { p1: { packed: p1.packed, source: p1.source }, p2: { packed: p2.packed, source: p2.source } },
    agents,
    agentSeeds: { p1: 1, p2: 2 },
    provenance: PROVENANCE,
  });
}

const AGENTS = [{ name: 'max-damage', make: (): PlayerAgent => maxDamage }];

describe.each(AGENTS)('$name', ({ make }) => {
  it('plays seeded games with no compromised game, and each record replays', { timeout: 120_000 }, () => {
    const games = tierSize({ smoke: 3, full: 30 });
    for (let g = 0; g < games; g++) {
      const asP1 = play(g, { p1: make(), p2: movesFirst });
      const asP2 = play(g, { p1: movesFirst, p2: make() });
      for (const record of [asP1, asP2]) {
        expect(record.compromised).toBeNull();
        expect(record.result.ended).toBe(true);
        expect(replayGame(record)).toEqual([]);
      }
    }
  });

  it('an instance that has played game A plays game B as a fresh instance does', { timeout: 60_000 }, () => {
    const used = make();
    const gameA = play(1, { p1: used, p2: movesFirst });
    expect(gameA.events.length).toBeGreaterThan(0);
    const afterA = play(2, { p1: used, p2: movesFirst });
    const fresh = play(2, { p1: make(), p2: movesFirst });
    expect(afterA).toEqual(fresh);
  });

  it('played twice, the records are equal', { timeout: 60_000 }, () => {
    expect(play(0, { p1: make(), p2: movesFirst })).toEqual(play(0, { p1: make(), p2: movesFirst }));
  });

  it('game 0 has the pinned log hash on every system', { timeout: 60_000 }, () => {
    expect(play(0, { p1: make(), p2: movesFirst }).logHash).toBe('20f2b368856a35cfb46c44d45740e7baf15fe6023967f575ab8c6a8e1e5d4b17');
  });
});

describe('a failure compromises the game (spec 6.10)', () => {
  it('the tracker: a line it cannot read', { timeout: 60_000 }, () => {
    const wrapping: PlayerAgent = {
      kind: 'player',
      info: maxDamage.info,
      start(game: GameStart) {
        const decide = maxDamage.start(game);
        let calls = 0;
        return (observation: PlayerObservation): Action => {
          calls += 1;
          const handed =
            calls === 3 ? { ...observation, newLines: [...observation.newLines, 'not a protocol line'] } : observation;
          return decide(handed);
        };
      },
    };
    const record = play(3, { p1: wrapping, p2: movesFirst });
    expect(record.compromised).toMatchObject({ reason: 'calculator-error', side: 'p1', detail: 'protocol-exception' });
    expect(record.result).toMatchObject({ ended: false, winner: null });
    expect(replayGame(record)).toEqual([]);
  });

  it('the calculator: a query it refuses', { timeout: 60_000 }, () => {
    hooks.damageRolls = () => {
      throw new AdapterError('calculator-exception', 'the calculator refuses');
    };
    const record = play(3, { p1: maxDamage, p2: movesFirst });
    expect(record.compromised).toMatchObject({ reason: 'calculator-error', side: 'p1', detail: 'calculator-exception' });
    expect(record.result).toMatchObject({ ended: false, winner: null });
    expect(replayGame(record)).toEqual([]);
  });
});
