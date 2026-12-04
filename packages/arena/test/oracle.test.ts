import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { Action, PlayerAgent, PlayerObservation, SideId } from '@battlelens/core';
import { random } from '@battlelens/agents';
import { playGame } from '../src/index.js';
import type { OracleAgent, OracleObservation } from '../src/index.js';
import { gameOptions } from './helpers.js';

const RANDOM = toFormatId('gen9randombattle');

function stubOracle(observations: OracleObservation[]): OracleAgent {
  return {
    kind: 'oracle',
    info: { id: 'stub-oracle', version: '1', settings: {}, datasets: [] },
    start() {
      return (observation): Action => {
        observations.push(observation);
        const { possiblyIllegal: _flag, ...first } = observation.legalActions[0] as Record<string, unknown>;
        return first as unknown as Action;
      };
    },
  };
}

function playerSpy(inner: PlayerAgent, seen: PlayerObservation[]): PlayerAgent {
  return {
    kind: 'player',
    info: inner.info,
    start(game) {
      const decide = inner.start(game);
      return (obs): Action => {
        seen.push(obs);
        return decide(obs);
      };
    },
  };
}

describe('the oracle interface', () => {
  it.each([['p1'], ['p2']] as const)('a game with an oracle agent as %s is labelled oracle', (side: SideId) => {
    const other: SideId = side === 'p1' ? 'p2' : 'p1';
    const oracle = stubOracle([]);
    const options = { ...gameOptions(RANDOM, 0, { p1: random, p2: random }), agents: { [side]: oracle, [other]: random } as Record<SideId, OracleAgent | PlayerAgent> };
    const record = playGame(options);
    expect(record.label).toBe('oracle');
    expect(record.agents[side].kind).toBe('oracle');
    expect(record.agents[other].kind).toBe('player');
    expect(record.compromised).toBeNull();
  });

  it('a game between player agents is labelled player', () => {
    const record = playGame(gameOptions(RANDOM, 0, { p1: random, p2: random }));
    expect(record.label).toBe('player');
  });

  it('the oracle is given the truth as plain data and a list without doubts', () => {
    const observations: OracleObservation[] = [];
    const options = { ...gameOptions(RANDOM, 0, { p1: random, p2: random }), agents: { p1: stubOracle(observations), p2: random } };
    playGame(options);
    expect(observations.length).toBeGreaterThan(0);
    for (const o of observations) {
      expect(Object.keys(o).sort()).toEqual(['format', 'legalActions', 'newLines', 'request', 'side', 'truth']);
      expect(JSON.parse(JSON.stringify(o))).toEqual(o);
      expect(o.legalActions.every((a) => !('possiblyIllegal' in a))).toBe(true);
    }
    expect(observations[0]!.truth.sides.p2.team).toHaveLength(6);
  });

  it('the player agent in the same game is given no truth', () => {
    const seen: PlayerObservation[] = [];
    const options = {
      ...gameOptions(RANDOM, 0, { p1: random, p2: random }),
      agents: { p1: stubOracle([]), p2: playerSpy(random, seen) },
    };
    playGame(options);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((o) => !('truth' in o))).toBe(true);
  });
});
