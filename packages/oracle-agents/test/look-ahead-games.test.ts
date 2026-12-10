// S2-39: oracle-look-ahead plays seeded games, forgets between games and repeats.
import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { PlayerAgent, SideId } from '@battlelens/core';
import { playGame, replayGame } from '@battlelens/arena';
import type { GameRecord, OracleAgent } from '@battlelens/arena';
import { movesFirst } from '@battlelens/agents';
import { LOOK_AHEAD_DEFAULTS } from '@battlelens/payoff';
import { generateTeam } from '@battlelens/sim-adapter';
import { seed4, tierSize } from '@battlelens/testkit';
import { oracleLookAhead } from '../src/index.js';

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
function play(g: number, agents: Readonly<Record<SideId, PlayerAgent | OracleAgent>>): GameRecord {
  const team = (seed: number) => ({
    packed: generateTeam(RANDOM, seed4(seed)),
    source: { kind: 'generated' as const, seed: seed4(seed) },
  });
  return playGame({
    format: RANDOM,
    seed: seed4(BATTLE_SEED + g),
    teams: { p1: team(TEAM_SEED + 2 * g), p2: team(TEAM_SEED + 2 * g + 1) },
    agents,
    agentSeeds: { p1: 1, p2: 2 },
    provenance: PROVENANCE,
  });
}

const make = (): OracleAgent => oracleLookAhead({ ...LOOK_AHEAD_DEFAULTS, k: 1 });

describe('oracle-look-ahead', () => {
  it('plays seeded games with no compromised game, and each record replays', { timeout: 300_000 }, () => {
    const games = tierSize({ smoke: 2, full: 12 });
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

  it('an instance that has played game A plays game B as a fresh instance does', { timeout: 300_000 }, () => {
    const used = make();
    const gameA = play(1, { p1: used, p2: movesFirst });
    expect(gameA.events.length).toBeGreaterThan(0);
    const afterA = play(2, { p1: used, p2: movesFirst });
    const fresh = play(2, { p1: make(), p2: movesFirst });
    expect(afterA).toEqual(fresh);
  });

  it('played twice, the records are equal', { timeout: 300_000 }, () => {
    expect(play(0, { p1: make(), p2: movesFirst })).toEqual(play(0, { p1: make(), p2: movesFirst }));
  });

  it('game 0 has the pinned log hash on every system', { timeout: 300_000 }, () => {
    expect(play(0, { p1: make(), p2: movesFirst }).logHash).toBe('84e0511947e25125fd5d2aaea93718240742288c7a88f5c6b77dcab50fc0f7c5');
  });
});
