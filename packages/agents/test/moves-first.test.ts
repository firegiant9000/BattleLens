import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { Action, GameStart, LegalAction, PlayerObservation } from '@battlelens/core';
import { movesFirst } from '../src/index.js';

const FORMAT = toFormatId('gen9randombattle');
const START: GameStart = { format: FORMAT, side: 'p1', seed: 3 };
const DECISIONS = 100;

function observation(list: readonly LegalAction[]): PlayerObservation {
  return { format: FORMAT, side: 'p1', request: '{}', legalActions: list, newLines: [], refused: null };
}

function decide(list: readonly LegalAction[]): Action[] {
  const decideNext = movesFirst.start(START);
  const seen: Action[] = [];
  for (let i = 0; i < DECISIONS; i++) seen.push(decideNext(observation(list)));
  return seen;
}

describe('moves-first agent', () => {
  it('describes itself', () => {
    expect(movesFirst.kind).toBe('player');
    expect(movesFirst.info).toEqual({ id: 'moves-first', version: '1', settings: {}, datasets: [] });
  });
  it('takes a gimmick as soon as one is offered', () => {
    const seen = decide([
      { kind: 'move', slot: 1 },
      { kind: 'move', slot: 1, modifier: 'terastallize' },
      { kind: 'move', slot: 2 },
      { kind: 'switch', slot: 2 },
    ]);
    expect(seen).toHaveLength(DECISIONS);
    for (const action of seen) expect(action).toEqual({ kind: 'move', slot: 1, modifier: 'terastallize' });
  });
  it('never switches while it has a move', () => {
    const seen = decide([
      { kind: 'move', slot: 1 },
      { kind: 'move', slot: 2 },
      { kind: 'switch', slot: 2 },
    ]);
    for (const action of seen) expect(action.kind).toBe('move');
    expect(seen).toContainEqual({ kind: 'move', slot: 1 });
    expect(seen).toContainEqual({ kind: 'move', slot: 2 });
  });
  it('switches when it has no move', () => {
    const seen = decide([
      { kind: 'switch', slot: 2 },
      { kind: 'switch', slot: 3 },
    ]);
    expect(seen).toContainEqual({ kind: 'switch', slot: 2 });
    expect(seen).toContainEqual({ kind: 'switch', slot: 3 });
  });
  it('takes default at team preview', () => {
    const seen = decide([{ kind: 'default' }]);
    for (const action of seen) expect(action).toEqual({ kind: 'default' });
  });
  it('treats a move flagged possiblyIllegal as a move', () => {
    const seen = decide([{ kind: 'move', slot: 1, possiblyIllegal: true }, { kind: 'switch', slot: 2 }]);
    for (const action of seen) expect(action).toMatchObject({ kind: 'move', slot: 1 });
  });
  it('throws when it is offered nothing', () => {
    expect(() => movesFirst.start(START)(observation([]))).toThrow();
  });
});
