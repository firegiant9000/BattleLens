import { describe, expect, it } from 'vitest';
import { toFormatId } from '../src/index.js';
import type { Action, PlayerAgent, PlayerObservation } from '../src/index.js';

describe('player agent types', () => {
  it('a player agent is plain data in and an action out', () => {
    const agent: PlayerAgent = {
      kind: 'player',
      info: { id: 'first', version: '1', settings: {}, datasets: [] },
      start: () => (observation) => observation.legalActions[0] as Action,
    };
    const decide = agent.start({ format: toFormatId('gen9randombattle'), side: 'p1', seed: 1 });
    const observation: PlayerObservation = {
      format: toFormatId('gen9randombattle'), side: 'p1', request: '{}',
      legalActions: [{ kind: 'default' }], newLines: [], refused: null,
    };
    expect(decide(observation)).toEqual({ kind: 'default' });
  });
});
