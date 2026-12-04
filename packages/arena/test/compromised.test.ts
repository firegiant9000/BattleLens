import { describe, expect, it } from 'vitest';
import { AdapterError } from '@battlelens/core';
import type { PlayerAgent, SideId } from '@battlelens/core';
import { random } from '@battlelens/agents';
import { playGame } from '../src/index.js';
import { FOUR_FORMATS, gameOptions } from './helpers.js';

const cyclic: Record<string, unknown> = { kind: 'move', slot: 1 };
cyclic.self = cyclic;

const CASES: readonly (readonly [string, () => unknown, string, string | null])[] = [
  ['an unlisted slot', () => ({ kind: 'move', slot: 9 }), 'agent-unlisted-action', '{"kind":"move","slot":9}'],
  [
    'an unlisted modifier',
    () => ({ kind: 'switch', slot: 1, modifier: 'mega' }),
    'agent-unlisted-action',
    '{"kind":"switch","slot":1,"modifier":"mega"}',
  ],
  ['a string', () => 'move 1', 'agent-unlisted-action', '"move 1"'],
  ['undefined', () => undefined, 'agent-unlisted-action', null],
  ['NaN', () => NaN, 'agent-unlisted-action', 'null'],
  ['a function', () => () => 1, 'agent-unlisted-action', null],
  ['a self-referring object', () => cyclic, 'agent-unlisted-action', null],
  [
    'a thrown Error',
    () => {
      throw new Error('boom');
    },
    'agent-error',
    null,
  ],
  [
    'a thrown AdapterError',
    () => {
      throw new AdapterError('calculator-exception', 'no');
    },
    'calculator-error',
    'calculator-exception',
  ],
];

describe('games compromised by an agent', () => {
  for (const format of FOUR_FORMATS) {
    it.each(CASES)(`${format}: third answer is %s`, (_name, third, reason, detail) => {
      const calls = { p1: 0, p2: 0 };
      const counting = (side: SideId, inner: PlayerAgent): PlayerAgent => ({
        kind: 'player',
        info: inner.info,
        start(game) {
          const decide = inner.start(game);
          return (obs) => {
            calls[side] += 1;
            if (side === 'p1' && calls.p1 === 3) return third() as never;
            return decide(obs);
          };
        },
      });
      const options = gameOptions(format, 0, { p1: counting('p1', random), p2: counting('p2', random) });
      const record = playGame(options);
      expect(record.compromised).toMatchObject({ reason, side: 'p1', detail });
      expect(record.compromised?.message).toEqual(expect.any(String));
      expect(record.result).toEqual({ ended: false, winner: null, turns: expect.any(Number) });
      expect(record.logHash).toMatch(/^[0-9a-f]{64}$/);
      // p1's third answer was the last call it got; p2 had been asked once per earlier decision point.
      expect(calls.p1).toBe(3);
      expect(record.events).toHaveLength(2 + calls.p2);
    });
  }
});
