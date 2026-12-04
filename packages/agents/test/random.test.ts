import { describe, expect, it } from 'vitest';
import { mulberry32, toFormatId } from '@battlelens/core';
import type { Action, GameStart, LegalAction, PlayerObservation } from '@battlelens/core';
import { random } from '../src/index.js';

const FORMAT = toFormatId('gen9randombattle');
const START: GameStart = { format: FORMAT, side: 'p1', seed: 7 };

function observation(list: readonly LegalAction[]): PlayerObservation {
  return { format: FORMAT, side: 'p1', request: '{}', legalActions: list, newLines: [], refused: null };
}

const LIST: Action[] = [
  { kind: 'move', slot: 1 },
  { kind: 'move', slot: 2 },
  { kind: 'switch', slot: 2 },
];

describe('random agent', () => {
  it('describes itself', () => {
    expect(random.kind).toBe('player');
    expect(random.info).toEqual({ id: 'random', version: '1', settings: {}, datasets: [] });
  });
  it('draws as mulberry32 does, from its game seed', () => {
    const decide = random.start({ format: FORMAT, side: 'p1', seed: 7 });
    const draw = mulberry32(7);
    for (let i = 0; i < 50; i++) expect(decide(observation(LIST))).toEqual(LIST[Math.floor(draw() * LIST.length)]);
  });
  it('two games with the same seed decide alike, and every action is reached', () => {
    const a = random.start(START);
    const b = random.start(START);
    const seqA: Action[] = [];
    const seqB: Action[] = [];
    for (let i = 0; i < 200; i++) {
      seqA.push(a(observation(LIST)));
      seqB.push(b(observation(LIST)));
    }
    expect(seqA).toEqual(seqB);
    for (const action of LIST) expect(seqA).toContainEqual(action);
  });
  it('throws when it is offered nothing', () => {
    expect(() => random.start(START)(observation([]))).toThrow();
  });
});
