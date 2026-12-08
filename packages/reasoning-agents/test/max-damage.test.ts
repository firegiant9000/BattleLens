// S2-16: the max-damage agent: one fixed guess about the opposing Pokemon, decisions as decideByDamage takes them.
import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { Action, GameStart, PlayerAgent, SideId } from '@battlelens/core';
import { playGame } from '@battlelens/arena';
import type { GameRecord } from '@battlelens/arena';
import { movesFirst } from '@battlelens/agents';
import { generateTeam } from '@battlelens/sim-adapter';
import { seed4, tierSize } from '@battlelens/testkit';
import { createPlayerView } from '@battlelens/player-view';
import { FIXED_GUESS, decideByDamage, maxDamage, maxDamageExplained } from '../src/index.js';

const RANDOM = toFormatId('gen9randombattle');
const PROVENANCE = {
  commit: '0000000000000000000000000000000000000000',
  dirty: false,
  node: 'v0.0.0',
  os: { platform: 'test', release: '0', arch: 'test' },
  packages: {},
};

/** A game of gen9randombattle: generated teams from the given team seeds, p1 and p2 as given. */
function play(
  battle: number,
  teamSeeds: Readonly<Record<SideId, number>>,
  agents: Readonly<Record<SideId, PlayerAgent>>,
): GameRecord {
  const team = (side: SideId) => ({
    packed: generateTeam(RANDOM, seed4(teamSeeds[side])),
    source: { kind: 'generated' as const, seed: seed4(teamSeeds[side]) },
  });
  return playGame({
    format: RANDOM,
    seed: seed4(battle),
    teams: { p1: team('p1'), p2: team('p2') },
    agents,
    agentSeeds: { p1: 1, p2: 2 },
    provenance: PROVENANCE,
  });
}

describe('max-damage', () => {
  it('says what it is', () => {
    expect(maxDamage.info).toEqual({ id: 'max-damage', version: '1', settings: { guess: FIXED_GUESS }, datasets: [] });
  });

  it('will not start outside gen9randombattle', () => {
    expect(() => maxDamage.start({ format: toFormatId('gen9ou'), side: 'p1', seed: 1 })).toThrow(/gen9randombattle/);
  });

  it('decides as decideByDamage does with the fixed guess, at every decision of a game', { timeout: 30_000 }, () => {
    const games = tierSize({ smoke: 2, full: 8 });
    let decisions = 0;
    let byRule = 0;
    for (let g = 0; g < games; g++) {
      const checking: PlayerAgent = {
        kind: 'player',
        info: maxDamage.info,
        start(game: GameStart) {
          const decide = maxDamageExplained.start(game);
          const ownView = createPlayerView(game);
          return (observation) => {
            const answer = decide(observation);
            const expected = decideByDamage(ownView(observation), [{ weight: 1, ...FIXED_GUESS }]);
            expect(answer).toEqual(expected);
            decisions += 1;
            if (answer.explanation.took === 'rule') byRule += 1;
            return answer.action;
          };
        },
      };
      const record = play(100 + g, { p1: 2 * g, p2: 2 * g + 1 }, { p1: checking, p2: movesFirst });
      expect(record.compromised).toBeNull();
    }
    expect(decisions).toBeGreaterThan(games);
    expect(byRule).toBeGreaterThan(0);
  });

  it('plays a game against moves-first that is not compromised', { timeout: 30_000 }, () => {
    const record = play(7, { p1: 3, p2: 4 }, { p1: maxDamage, p2: movesFirst });
    expect(record.compromised).toBeNull();
    expect(record.result.ended).toBe(true);
    expect(record.agents.p1.id).toBe('max-damage');
  });

  it('plays a game in which its own active Pokémon is transformed', { timeout: 30_000 }, () => {
    // Team seed 22 holds Ditto; with battle seed 0 it is active and has used Transform by a later decision.
    const TEAM_WITH_DITTO = 22;
    expect(generateTeam(RANDOM, seed4(TEAM_WITH_DITTO))).toMatch(/ditto/i);
    let transformedDecisions = 0;
    let transformedByRule = 0;
    const watching: PlayerAgent = {
      kind: 'player',
      info: maxDamage.info,
      start(game: GameStart) {
        const decide = maxDamageExplained.start(game);
        const ownView = createPlayerView(game);
        return (observation): Action => {
          const answer = decide(observation);
          const now = ownView(observation);
          expect(answer).toEqual(decideByDamage(now, [{ weight: 1, ...FIXED_GUESS }]));
          const own = now.team.find((p) => p.active);
          const tracked = now.tracked.sides[now.side].active;
          const other = now.tracked.sides[now.side === 'p1' ? 'p2' : 'p1'].active;
          // The request still names Ditto; the tracker follows the species it has become: the opposing one.
          if (own !== undefined && tracked !== null && own.species === 'Ditto' && tracked.species !== 'Ditto') {
            transformedDecisions += 1;
            expect(tracked.species).toBe(other?.species);
            if (answer.explanation.took === 'rule') transformedByRule += 1;
          }
          return answer.action;
        };
      },
    };
    const record = play(0, { p1: TEAM_WITH_DITTO, p2: 1022 }, { p1: watching, p2: movesFirst });
    expect(transformedDecisions).toBeGreaterThan(0);
    expect(transformedByRule).toBeGreaterThan(0);
    expect(record.compromised).toBeNull();
  });
});
